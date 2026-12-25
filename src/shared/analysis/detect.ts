import type {
  AnalysisSettings,
  CutReason,
  CutSuggestion,
  RetakeGroup,
  TimeRange,
  Transcript,
  Word,
} from '../schema'
import { newId } from '../engine/ids'
import { overlapLength, rangeRemovingWords, round, subtractRanges, unionRanges } from './ranges'
import {
  collapseRepeats,
  compareKey,
  endsClause,
  endsSentence,
  isCutOff,
  normalizeWord,
  quote,
  wordsText,
} from './text'

/**
 * Pure detectors over transcripts and silence ranges. The main process (src/main/analysis) gets
 * silences from ffmpeg `silencedetect`, then `analyze()` (./analyze.ts) runs these and merges the result.
 *
 * Every detector returns cuts in SOURCE time that never reach into a word that should stay: a cut stops
 * `settings.padding` short of the neighbouring kept words (or half the gap, when the gap is shorter).
 */

/** Sounds that are never real words. Matched with repeated letters collapsed ("ummm" = "um"). */
const HESITATIONS = new Set(['um', 'uh', 'erm', 'er', 'ah', 'eh', 'hm', 'm', 'uhm', 'mhm'])

/** Words people double on purpose ("very very good", "no no no"), not stutters. */
const INTENTIONAL_DOUBLES = new Set([
  'very',
  'really',
  'no',
  'yes',
  'bye',
  'ha',
  'haha',
  'hey',
  'go',
  'more',
  'again',
  'okay',
  'knock',
  'tick',
  'blah',
  'na',
  'la',
  'boom',
  'wow',
])

/** Doubles that are sometimes grammatical ("I know that that works"). Flagged, with low confidence. */
const SOMETIMES_GRAMMATICAL = new Set(['that', 'had', 'is', 'do'])

/** Pause long enough to count as a boundary between phrases (seconds). */
const PHRASE_PAUSE = 0.25
/** Pause that ends a spoken line (seconds). */
const LINE_PAUSE = 0.6
/** Least room kept after a word's transcript end time before a silence cut (seconds). */
const TAIL_GUARD = 0.08

export type DetectCtx = { mediaId: string; makeId?: () => string }

function suggestion(
  ctx: DetectCtx,
  range: TimeRange,
  reason: CutReason,
  confidence: number,
  note: string,
): CutSuggestion {
  return {
    id: ctx.makeId ? ctx.makeId() : newId('sug'),
    mediaId: ctx.mediaId,
    sourceStart: round(range.start),
    sourceEnd: round(range.end),
    reason,
    confidence: Math.round(confidence * 100) / 100,
    note,
  }
}

const gapBefore = (words: readonly Word[], i: number): number =>
  i <= 0 ? Infinity : Math.max(0, words[i]!.start - words[i - 1]!.end)
const gapAfter = (words: readonly Word[], i: number): number =>
  i >= words.length - 1 ? Infinity : Math.max(0, words[i + 1]!.start - words[i]!.end)

/** True when the word is a hesitation sound listed in the settings' filler words. */
export function isHesitation(text: string, s: Pick<AnalysisSettings, 'fillerWords'>): boolean {
  const w = collapseRepeats(normalizeWord(text))
  if (!w || !HESITATIONS.has(w)) return false
  return s.fillerWords.some((f) => collapseRepeats(normalizeWord(f)) === w)
}

// ───────────────────────────── fillers ─────────────────────────────

type FillerHit = { from: number; to: number; confidence: number }

/**
 * Filler words. Hesitation sounds ("um", "uhh") always count. Words that are also real words ("like",
 * "you know", "I mean", "kind of") count only when spoken as an aside: followed by a comma or a pause,
 * not ending a sentence, and for "like" also preceded by one ("it was, like, huge" yes; "I like it" no).
 * Back-to-back fillers become one cut.
 */
export function findFillers(t: Transcript, s: AnalysisSettings, ctx?: Partial<DetectCtx>): CutSuggestion[] {
  const words = t.words
  const c: DetectCtx = { mediaId: t.mediaId, ...ctx }
  const phrases = s.fillerWords
    .map((f) => f.trim().toLowerCase().split(/\s+/).map(normalizeWord).filter(Boolean))
    .filter((p) => p.length > 0)
    .sort((a, b) => b.length - a.length)

  const hits: FillerHit[] = []
  for (let i = 0; i < words.length; i++) {
    if (isHesitation(words[i]!.text, s)) {
      hits.push({ from: i, to: i + 1, confidence: 0.9 })
      continue
    }
    for (const p of phrases) {
      if (p.length === 1 && HESITATIONS.has(collapseRepeats(p[0]!))) continue
      if (i + p.length > words.length) continue
      if (!p.every((tok, k) => normalizeWord(words[i + k]!.text) === tok)) continue
      const last = i + p.length - 1
      const before = i === 0 || endsClause(words[i - 1]!.text) || gapBefore(words, i) >= 0.2
      const after =
        (endsClause(words[last]!.text) || gapAfter(words, last) >= 0.2) &&
        !endsSentence(words[last]!.text) &&
        last < words.length - 1
      const needsBefore = p.length === 1 && p[0] === 'like'
      if (after && (before || !needsBefore)) {
        hits.push({ from: i, to: last + 1, confidence: before ? 0.6 : 0.45 })
        i = last
        break
      }
    }
  }

  // Merge adjacent hits ("um, uh") into one cut.
  const groups: FillerHit[] = []
  for (const h of hits) {
    const g = groups[groups.length - 1]
    if (g && g.to === h.from) {
      g.to = h.to
      g.confidence = Math.min(g.confidence, h.confidence)
    } else groups.push({ ...h })
  }

  return groups.map((g) => {
    const said = words
      .slice(g.from, g.to)
      .map((w) => normalizeWord(w.text))
      .join(' ')
    const note = g.to - g.from > 1 ? `fillers "${said}"` : `filler "${said}"`
    return suggestion(c, rangeRemovingWords(words, g.from, g.to, s.padding), 'filler', g.confidence, note)
  })
}

/**
 * Whisper often leaves "um" out of the transcript entirely. A gap between two words that ffmpeg says
 * was NOT silent is a likely dropped filler (or a breath, cough or laugh): suggested with low confidence.
 */
export function findVoicedGaps(
  t: Transcript,
  silences: readonly TimeRange[],
  s: AnalysisSettings,
  ctx?: Partial<DetectCtx> & { minGap?: number; minVoiced?: number },
): CutSuggestion[] {
  const c: DetectCtx = { mediaId: t.mediaId, makeId: ctx?.makeId }
  const minGap = ctx?.minGap ?? 0.4
  const minVoiced = ctx?.minVoiced ?? 0.2
  const words = t.words
  const out: CutSuggestion[] = []
  for (let i = 0; i + 1 < words.length; i++) {
    const gap = { start: words[i]!.end, end: words[i + 1]!.start }
    const len = gap.end - gap.start
    if (len < minGap) continue
    const voiced = len - overlapLength(gap, silences)
    if (voiced < minVoiced) continue
    const range = { start: gap.start + s.padding, end: gap.end - s.padding }
    if (range.end - range.start <= 0.05) continue
    out.push(
      suggestion(
        c,
        range,
        'filler',
        0.45,
        `${voiced.toFixed(1)}s of sound between ${quote(words, i, i + 1)} and ${quote(words, i + 1, i + 2)} that isn't in the transcript (often an "um", a breath or a laugh)`,
      ),
    )
  }
  return out
}

// ───────────────────────────── stutters ─────────────────────────────

/**
 * Repeated words or word pairs said back to back ("I I I think", "and then and then"), and cut-off
 * starts of the next word ("th- this"). Keeps the last repetition.
 */
export function findStutters(t: Transcript, s: AnalysisSettings, ctx?: Partial<DetectCtx>): CutSuggestion[] {
  const c: DetectCtx = { mediaId: t.mediaId, ...ctx }
  const words = t.words
  const keys = words.map((w) => compareKey(w.text))
  const out: CutSuggestion[] = []
  const maxGap = 1.0

  let i = 0
  while (i < words.length) {
    const key = keys[i]!
    if (!key || isHesitation(words[i]!.text, s)) {
      i++
      continue
    }

    // "th- this": a cut-off word that starts the next one.
    if (isCutOff(words[i]!.text) && i + 1 < words.length) {
      const next = keys[i + 1]!
      if (next.length > key.length && next.startsWith(key) && gapAfter(words, i) < maxGap) {
        out.push(
          suggestion(
            c,
            rangeRemovingWords(words, i, i + 1, s.padding),
            'stutter',
            0.8,
            `stutter "${key}- ${next}", kept "${next}"`,
          ),
        )
        i++
        continue
      }
    }

    // Immediate repetition of a 2-word or 1-word chunk.
    let found = false
    for (const n of [2, 1]) {
      if (i + 2 * n > words.length) continue
      const chunk = keys.slice(i, i + n)
      if (chunk.some((k) => !k)) continue
      if (n === 2 && chunk[0] === chunk[1]) continue // "no no no" is handled as n=1
      if (n === 1 && INTENTIONAL_DOUBLES.has(chunk[0]!)) continue
      let reps = 1
      while (i + (reps + 1) * n <= words.length) {
        const at = i + reps * n
        const same = chunk.every((k, j) => keys[at + j] === k)
        if (!same || gapBefore(words, at) >= maxGap) break
        reps++
      }
      if (reps < 2) continue
      let removeTo = i + (reps - 1) * n
      // "th- th- that": the last repeat is itself the cut-off start of the next word, so it goes too.
      const lastRep = words[removeTo]!
      const after = keys[removeTo + n]
      if (n === 1 && isCutOff(lastRep.text) && after && after.length > key.length && after.startsWith(key))
        removeTo += 1
      const lowConf = n === 1 && SOMETIMES_GRAMMATICAL.has(chunk[0]!)
      const confidence = lowConf ? 0.5 : n === 1 ? 0.8 : 0.75
      out.push(
        suggestion(
          c,
          rangeRemovingWords(words, i, removeTo, s.padding),
          'stutter',
          confidence,
          `stutter: "${chunk.join(' ')}" said ${reps} times, kept the last`,
        ),
      )
      i = removeTo === i + (reps - 1) * n ? removeTo + n : removeTo
      found = true
      break
    }
    if (!found) i++
  }
  return out
}

// ───────────────────────────── retakes ─────────────────────────────

/** A take as word indexes [from, to) into transcript.words. */
export type TakeSpan = { from: number; to: number }
export type RetakeSpans = { takes: TakeSpan[]; keep: number; matched: number; confidence: number }

/** Longest common subsequence length of two short token arrays. */
function lcs(a: readonly string[], b: readonly string[]): number {
  const dp = new Array<number>(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i++) {
    let prev = 0
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!
      dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j]!, dp[j - 1]!)
      prev = tmp
    }
  }
  return dp[b.length]!
}

/**
 * Lines said more than once ("so today I'm gonna show you how I— so today I'm going to show you my
 * setup."). Finds restarts that begin at a phrase boundary and repeat at least three words of an attempt
 * made within the last 20 s, chains further attempts, and picks the best take: complete beats cut off,
 * fewer fumbles beats more, more of the line beats less, later beats earlier on a tie.
 *
 * A second sentence that merely starts the same way ("I went to the store. I went to the gym.") is not
 * a retake: the earlier attempt must either be abandoned or match the new one almost word for word.
 */
export function findRetakeSpans(t: Transcript, s: AnalysisSettings): RetakeSpans[] {
  const words = t.words
  // Match on content words only, so "so today, um, I'm" still lines up with "so today I'm".
  const pos: number[] = [] // filtered position → word index
  for (let i = 0; i < words.length; i++) {
    if (compareKey(words[i]!.text) && !isHesitation(words[i]!.text, s)) pos.push(i)
  }
  const key = (p: number): string => compareKey(words[pos[p]!]!.text)
  const MIN_MATCH = 3
  const MAX_TAKE_WORDS = 30
  const MAX_TAKE_SECONDS = 20

  const isPhraseStart = (wi: number): boolean => {
    if (wi === 0) return true
    const prev = words[wi - 1]!
    return (
      endsClause(prev.text) ||
      isCutOff(prev.text) ||
      isHesitation(prev.text, s) ||
      words[wi]!.start - prev.end >= PHRASE_PAUSE
    )
  }

  const matchLen = (a: number, b: number): number => {
    let n = 0
    while (b + n < pos.length && a + n < b && key(a + n) === key(b + n)) n++
    return n
  }

  /** Is the attempt [a, b) (filtered positions) an earlier try of the line starting at b? */
  const restartAt = (a: number, b: number): { matched: number; abandoned: boolean } | null => {
    if (!isPhraseStart(pos[b]!)) return null
    const matched = matchLen(a, b)
    if (matched < MIN_MATCH) return null
    const len = b - a
    const first = Array.from({ length: len }, (_, k) => key(a + k))
    const second = Array.from({ length: Math.min(len + 2, pos.length - b) }, (_, k) => key(b + k))
    const ratio = lcs(first, second) / len
    const lastWord = words[pos[b - 1]!]!
    const firstAbandoned =
      isCutOff(lastWord.text) ||
      !endsSentence(lastWord.text) ||
      words.slice(pos[b - 1]! + 1, pos[b]!).some((w) => isHesitation(w.text, s))
    // The new attempt can be the fumbled one ("this is my lens. this is my, um, le- uh."): it trails
    // off on a cut-off word or a hesitation.
    const secondLine = words.slice(pos[b]!, lineEnd(pos[b]!, matched))
    const tail = secondLine.slice(-2)
    const secondAbandoned =
      secondLine.length < len + 2 && tail.some((w) => isCutOff(w.text) || isHesitation(w.text, s))
    const abandoned = firstAbandoned || secondAbandoned
    if (ratio >= 0.75 || (abandoned && ratio >= 0.5)) return { matched, abandoned }
    return null
  }

  const findNext = (a: number): { b: number; matched: number; abandoned: boolean } | null => {
    for (let b = a + 1; b < pos.length && b - a <= MAX_TAKE_WORDS; b++) {
      if (words[pos[b]!]!.start - words[pos[a]!]!.start > MAX_TAKE_SECONDS) break
      const r = restartAt(a, b)
      if (r) return { b, ...r }
    }
    return null
  }

  /** The last take runs to the end of its line: a sentence end, a long pause, or 40 words. */
  const lineEnd = (startWord: number, minWords: number): number => {
    let k = startWord
    let counted = 0
    for (; k < words.length; k++) {
      if (compareKey(words[k]!.text)) counted++
      const done = counted >= minWords
      if (done && (endsSentence(words[k]!.text) || gapAfter(words, k) >= LINE_PAUSE)) break
      if (counted >= 40) break
    }
    return Math.min(k + 1, words.length)
  }

  const groups: RetakeSpans[] = []
  let p = 0
  while (p < pos.length) {
    const first = findNext(p)
    if (!first) {
      p++
      continue
    }
    const starts = [p, first.b]
    let matched = first.matched
    let anyAbandoned = first.abandoned
    for (;;) {
      const next = findNext(starts[starts.length - 1]!)
      if (!next) break
      starts.push(next.b)
      matched = Math.min(matched, next.matched)
      anyAbandoned = anyAbandoned || next.abandoned
    }
    const takes: TakeSpan[] = starts.map((st, k) => {
      const from = pos[st]!
      if (k + 1 < starts.length) return { from, to: pos[starts[k + 1]!]! }
      return { from, to: lineEnd(from, matched) }
    })
    // Hesitations between takes belong to the gap, not the take (the filler pass cuts them).
    for (const tk of takes) {
      while (tk.to - 1 > tk.from && isHesitation(words[tk.to - 1]!.text, s)) tk.to--
    }
    groups.push({
      takes,
      keep: bestTake(words, takes, s),
      matched,
      confidence: anyAbandoned ? 0.85 : 0.65,
    })
    // Carry on after the matched part of the last take.
    p = starts[starts.length - 1]! + Math.max(1, matched)
  }
  return groups
}

function bestTake(words: readonly Word[], takes: readonly TakeSpan[], s: AnalysisSettings): number {
  const stats = takes.map((tk, k) => {
    const ws = words.slice(tk.from, tk.to)
    const content = ws.filter((w) => compareKey(w.text) && !isHesitation(w.text, s))
    const last = ws[ws.length - 1]
    const isLast = k === takes.length - 1
    const complete =
      !!last &&
      !isCutOff(last.text) &&
      (endsSentence(last.text) || (isLast && gapAfter(words, tk.to - 1) >= LINE_PAUSE))
    let fumbles = ws.filter((w) => isHesitation(w.text, s) || isCutOff(w.text)).length
    for (let j = 1; j < content.length; j++) {
      if (compareKey(content[j]!.text) === compareKey(content[j - 1]!.text)) fumbles++
    }
    const conf = ws.length ? ws.reduce((sum, w) => sum + (w.confidence ?? 1), 0) / ws.length : 0
    return { n: content.length, complete, fumbles, conf }
  })
  const maxN = Math.max(1, ...stats.map((x) => x.n))
  let best = 0
  let bestScore = -Infinity
  stats.forEach((x, k) => {
    const score = (x.complete ? 2 : 0) + x.n / maxN - 0.5 * x.fumbles - (1 - x.conf) + 0.01 * k
    if (score >= bestScore) {
      bestScore = score
      best = k
    }
  })
  return best
}

/** Lines said more than once; `keep` is the best take (by default the last complete, fluent one). */
export function findRetakes(t: Transcript, s: AnalysisSettings): RetakeGroup[] {
  return retakeGroupsFromSpans(t, findRetakeSpans(t, s))
}

export function retakeGroupsFromSpans(t: Transcript, spans: readonly RetakeSpans[]): RetakeGroup[] {
  return spans.map((g) => ({
    keep: g.keep,
    takes: g.takes.map((tk) => ({
      sourceStart: round(t.words[tk.from]!.start),
      sourceEnd: round(t.words[tk.to - 1]!.end),
      text: wordsText(t.words, tk.from, tk.to),
    })),
  }))
}

/** One cut per take that isn't kept. */
export function retakesToCuts(
  t: Transcript,
  groups: readonly RetakeSpans[],
  s: AnalysisSettings,
  ctx?: Partial<DetectCtx>,
): CutSuggestion[] {
  const c: DetectCtx = { mediaId: t.mediaId, ...ctx }
  const out: CutSuggestion[] = []
  for (const g of groups) {
    const kept = g.takes[g.keep]!
    const line = quote(t.words, kept.from, kept.to)
    const why = g.keep === g.takes.length - 1 ? 'kept the last take' : `kept take ${g.keep + 1}, the cleanest`
    g.takes.forEach((tk, k) => {
      if (k === g.keep) return
      out.push(
        suggestion(
          c,
          rangeRemovingWords(t.words, tk.from, tk.to, s.padding),
          'retake',
          g.confidence,
          `take ${k + 1} of ${g.takes.length} of ${line}, ${why}`,
        ),
      )
    })
  }
  return out
}

// ───────────────────────────── silences ─────────────────────────────

/** Pauses between words (and before the first / after the last) at least `minGap` long. */
export function wordGapSilences(t: Transcript, minGap: number, duration?: number): TimeRange[] {
  const words = t.words
  const out: TimeRange[] = []
  if (!words.length) return out
  if (words[0]!.start >= minGap) out.push({ start: 0, end: words[0]!.start })
  for (let i = 0; i + 1 < words.length; i++) {
    const gap = { start: words[i]!.end, end: words[i + 1]!.start }
    if (gap.end - gap.start >= minGap) out.push(gap)
  }
  const last = words[words.length - 1]!
  if (duration !== undefined && duration - last.end >= minGap) out.push({ start: last.end, end: duration })
  return out
}

/**
 * Silences longer than settings.minSilence, shrunk by settings.padding on each side (except at the very
 * start or end of the file, which are cut flush and marked as dead air). With `words`, no cut ever reaches
 * into a word or its padding: ffmpeg can call a quiet word "silence".
 */
export function silencesToCuts(
  mediaId: string,
  silences: readonly TimeRange[],
  s: AnalysisSettings,
  opts: {
    duration?: number
    words?: readonly Word[]
    confidence?: number
    makeId?: () => string
  } = {},
): CutSuggestion[] {
  const c: DetectCtx = { mediaId, makeId: opts.makeId }
  const edge = 0.05
  // Word endings (a released "t", a trailing "s") are quieter than onsets and transcript end times run
  // early, so keep a little more after each word than before it.
  const tail = Math.max(s.padding, TAIL_GUARD)
  const protect = (opts.words ?? []).map((w) => ({
    start: w.start - s.padding,
    end: w.end + tail,
  }))
  const out: CutSuggestion[] = []
  for (const sil of unionRanges(silences)) {
    const len = sil.end - sil.start
    if (len < s.minSilence) continue
    const atStart = sil.start <= edge
    const atEnd = opts.duration !== undefined && sil.end >= opts.duration - edge
    const range = {
      start: atStart ? 0 : sil.start + s.padding,
      end: atEnd ? opts.duration! : sil.end - s.padding,
    }
    for (const piece of subtractRanges(range, protect)) {
      if (piece.end - piece.start < 0.1) continue
      const reason: CutReason =
        atStart && piece.start === 0
          ? 'dead-air-start'
          : atEnd && piece.end === opts.duration
            ? 'dead-air-end'
            : 'silence'
      const note =
        reason === 'dead-air-start'
          ? `${len.toFixed(1)}s of silence at the start`
          : reason === 'dead-air-end'
            ? `${len.toFixed(1)}s of silence at the end`
            : `${len.toFixed(1)}s pause`
      const confidence = opts.confidence ?? (reason === 'silence' ? 0.9 : 0.95)
      out.push(suggestion(c, piece, reason, confidence, note))
    }
  }
  return out
}

/**
 * Footage before the first word and after the last one, even when it isn't silent (fiddling with the
 * camera, walking into frame). Only for media with speech.
 */
export function deadAirCuts(
  t: Transcript,
  s: AnalysisSettings,
  duration: number | undefined,
  ctx?: Partial<DetectCtx>,
): CutSuggestion[] {
  const c: DetectCtx = { mediaId: t.mediaId, ...ctx }
  const words = t.words
  if (!words.length) return []
  const out: CutSuggestion[] = []
  const first = words[0]!
  const end = first.start - s.padding
  if (first.start >= s.minSilence && end > 0.1) {
    out.push(suggestion(c, { start: 0, end }, 'dead-air-start', 0.75, 'nothing said before the first word'))
  }
  const last = words[words.length - 1]!
  const start = last.end + s.padding
  if (duration !== undefined && duration - last.end >= s.minSilence && duration - start > 0.1) {
    out.push(
      suggestion(c, { start, end: duration }, 'dead-air-end', 0.75, 'nothing said after the last word'),
    )
  }
  return out
}

// ───────────────────────────── merging ─────────────────────────────

/** When cuts overlap, the merged cut takes the most specific reason. */
const REASON_PRIORITY: CutReason[] = [
  'retake',
  'mistake',
  'stutter',
  'filler',
  'off-topic',
  'dead-air-start',
  'dead-air-end',
  'silence',
]

/**
 * Merge overlapping suggestions (per media file) so the edit list has no overlapping cuts. With `gap`,
 * cuts closer than that are joined too, unless a protected range (a kept word) sits between them, so the
 * edit isn't left with slivers a frame or two long.
 */
export function mergeSuggestions(
  list: CutSuggestion[],
  opts: { gap?: number; protect?: readonly TimeRange[] } = {},
): CutSuggestion[] {
  const gap = opts.gap ?? 0
  const protect = opts.protect ?? []
  const byMedia = new Map<string, CutSuggestion[]>()
  for (const sug of list) {
    if (sug.sourceEnd <= sug.sourceStart) continue
    const arr = byMedia.get(sug.mediaId) ?? []
    arr.push(sug)
    byMedia.set(sug.mediaId, arr)
  }

  const out: CutSuggestion[] = []
  for (const arr of byMedia.values()) {
    arr.sort((a, b) => a.sourceStart - b.sourceStart || b.sourceEnd - a.sourceEnd)
    let group: CutSuggestion[] = []
    let end = -Infinity
    for (const sug of arr) {
      const joinable =
        sug.sourceStart <= end ||
        (sug.sourceStart - end <= gap && overlapLength({ start: end, end: sug.sourceStart }, protect) === 0)
      if (group.length && joinable) {
        group.push(sug)
        end = Math.max(end, sug.sourceEnd)
      } else {
        if (group.length) out.push(combine(group))
        group = [sug]
        end = sug.sourceEnd
      }
    }
    if (group.length) out.push(combine(group))
  }
  return out.sort((a, b) => a.mediaId.localeCompare(b.mediaId) || a.sourceStart - b.sourceStart)
}

function combine(group: CutSuggestion[]): CutSuggestion {
  if (group.length === 1) return { ...group[0]! }
  const start = Math.min(...group.map((g) => g.sourceStart))
  const end = Math.max(...group.map((g) => g.sourceEnd))
  const len = (g: CutSuggestion): number => g.sourceEnd - g.sourceStart
  const lead = [...group].sort(
    (a, b) => REASON_PRIORITY.indexOf(a.reason) - REASON_PRIORITY.indexOf(b.reason) || len(b) - len(a),
  )[0]!
  // A sure cut stays sure when an unsure neighbour (a voiced gap, a short pause) joins it.
  const confidence = Math.max(...group.map((g) => g.confidence))
  const notes = [lead, ...group.filter((g) => g !== lead)].map((g) => g.note).filter((n): n is string => !!n)
  const note = [...new Set(notes)].join('; ')
  return {
    ...lead,
    sourceStart: round(start),
    sourceEnd: round(end),
    confidence: Math.round(Math.min(1, confidence) * 100) / 100,
    ...(note ? { note } : {}),
  }
}
