import { produce, type Draft } from 'immer'
import {
  Color,
  TextStyle,
  type CaptionCue,
  type CaptionMode,
  type CaptionTrack,
  type CaptionWord,
  type EditOp,
  type Project,
} from '../schema'
import { EditError } from './errors'
import { newId } from './ids'
import { EPS, mainTrack, sourceOut, sourceToTimeline } from './timeline'

export interface CaptionOptions {
  /** A pause longer than this (seconds) between words always starts a new cue. */
  maxGap?: number
  /** Phrase mode: most words on screen at once. */
  maxPhraseWords?: number
  /** Phrase mode: longest a cue stays up (seconds) before breaking at the next word. */
  maxPhraseSeconds?: number
  /** Keep a cue on screen until the next one if the gap between them is shorter than this, so captions don't flicker. */
  holdGap?: number
}

const DEFAULTS: Required<CaptionOptions> = {
  maxGap: 0.6,
  maxPhraseWords: 10,
  maxPhraseSeconds: 4,
  holdGap: 0.35,
}

/** Default look for a new caption track: bold white with a shadow, a little larger than plain text. */
export const CAPTION_STYLE: TextStyle = { ...TextStyle.parse({}), fontSize: 0.055 }
export const DEFAULT_HIGHLIGHT = '#ffe600'

/** A spoken word placed on the timeline, with a stable key into its transcript. */
export interface TimelineWord extends CaptionWord {
  key: string
  /**
   * How long the speaker paused before this word, in seconds. Across an edit point this is the gap
   * in the source (a removed "um" is a short pause; a removed retake is a long one), and Infinity
   * when the footage jumps to another file or back in time. Defaults to the timeline gap.
   */
  pauseBefore?: number
}

/**
 * Words that are still in the edit, in TIMELINE time, in playback order. Walks the main track's
 * media clips and maps each transcript word through the clip's sourceIn and speed. A word stays if
 * its middle is inside the part of the file the clip plays, so a cut that clips the edge of a word
 * keeps or drops it whole, never as a fragment. Times are clamped to the clip.
 */
export function timelineWords(project: Project): TimelineWord[] {
  const main = mainTrack(project)
  if (!main) return []
  const out: TimelineWord[] = []
  let prev: { mediaId: string; clipId: string; srcEnd: number; end: number } | undefined
  for (const c of main.clips) {
    if (c.type !== 'media') continue
    const transcript = project.transcripts[c.mediaId]
    if (!transcript) continue
    const inS = c.sourceIn
    const outS = sourceOut(c)
    transcript.words.forEach((w, i) => {
      const text = w.text.trim()
      const end = Math.max(w.end, w.start)
      const mid = (w.start + end) / 2
      if (!text || mid < inS - EPS || mid >= outS - EPS) return
      const s = sourceToTimeline(c, Math.max(w.start, inS))
      const e = sourceToTimeline(c, Math.min(end, outS))
      const start = Math.max(s, prev?.end ?? 0)
      let pauseBefore: number | undefined
      if (prev && prev.clipId !== c.id)
        pauseBefore =
          prev.mediaId === c.mediaId && w.start >= prev.srcEnd - EPS
            ? Math.max(start - prev.end, w.start - prev.srcEnd)
            : Infinity
      const word: TimelineWord = { key: `${c.mediaId}_${i}`, text, start, end: Math.max(e, start) }
      if (pauseBefore !== undefined) word.pauseBefore = pauseBefore
      out.push(word)
      prev = { mediaId: c.mediaId, clipId: c.id, srcEnd: end, end: word.end }
    })
  }
  return out
}

const SENTENCE_END = /[.!?…]["'”’)\]]*$/
const CLAUSE_END = /[,;:—–]["'”’)\]]*$/

/** Group timeline words into cues. Pure: cue ids come from the first word, so they stay put across edits. */
export function groupCues(
  words: TimelineWord[],
  mode: CaptionMode,
  maxWordsPerCue = 3,
  options: CaptionOptions = {},
): CaptionCue[] {
  const o = { ...DEFAULTS, ...options }
  const groups: TimelineWord[][] = []
  let cur: TimelineWord[] = []
  for (const w of words) {
    const prev = cur.at(-1)
    if (prev) {
      const gap = w.pauseBefore ?? w.start - prev.end
      const first = cur[0]!
      const brk =
        gap > o.maxGap ||
        SENTENCE_END.test(prev.text) ||
        (mode === 'word'
          ? cur.length >= maxWordsPerCue
          : cur.length >= o.maxPhraseWords ||
            w.end - first.start > o.maxPhraseSeconds ||
            (CLAUSE_END.test(prev.text) && cur.length >= Math.ceil(o.maxPhraseWords / 2)))
      if (brk) {
        groups.push(cur)
        cur = []
      }
    }
    cur.push(w)
  }
  if (cur.length) groups.push(cur)

  const seen = new Map<string, number>()
  const cues: CaptionCue[] = []
  groups.forEach((g, i) => {
    const first = g[0]!
    const last = g.at(-1)!
    const next = groups[i + 1]?.[0]
    let end = last.end
    if (next && next.start - end < o.holdGap) end = next.start
    if (end - first.start <= EPS) end = Math.min(first.start + 0.1, next ? next.start : first.start + 0.1)
    if (end - first.start <= EPS) return // zero-length words squeezed together: nothing to show
    const n = (seen.get(first.key) ?? 0) + 1
    seen.set(first.key, n)
    cues.push({
      id: `cue_${first.key}${n > 1 ? `_${n}` : ''}`,
      start: first.start,
      end,
      text: g.map((w) => w.text).join(' '),
      words: g.map((w) => ({ text: w.text, start: w.start, end: Math.min(w.end, end) })),
    })
  })
  return cues
}

/**
 * Build caption cues in TIMELINE time from the transcripts of clips on the main track.
 * Words cut out of the edit disappear; words inside kept clips are mapped through sourceIn/speed.
 * - `word`: up to `maxWordsPerCue` words, breaking early at sentence ends and pauses.
 * A cue never runs across an edit point that removed a long stretch (a retake) or jumps to other
 * footage; short removals (a filler word, a breath) don't break it.
 * - `phrase`: a sentence (or a long sentence's clause) at a time, capped by `maxPhraseWords` and `maxPhraseSeconds`.
 * Cues come back sorted and never overlap.
 */
export function buildCaptionCues(
  project: Project,
  mode: 'word' | 'phrase',
  maxWordsPerCue = 3,
  options: CaptionOptions = {},
): CaptionCue[] {
  return groupCues(timelineWords(project), mode, maxWordsPerCue, options)
}

function sameCues(a: readonly CaptionCue[], b: readonly CaptionCue[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

/** Rebuild cues of caption tracks that weren't edited by hand. Works on a draft; leaves unchanged tracks untouched. */
export function refreshCaptionCues(p: Draft<Project>): void {
  for (const cap of p.captions) {
    if (cap.manuallyEdited) continue
    const cues = buildCaptionCues(p as Project, cap.mode, cap.maxWordsPerCue)
    if (!sameCues(cap.cues as CaptionCue[], cues)) cap.cues = cues
  }
}

/**
 * Pure version of the refresh, for changes made outside an edit list (a transcript arriving, a
 * transcript corrected). Returns the same object when nothing changed.
 */
export function refreshCaptions(project: Project): Project {
  return produce(project, refreshCaptionCues)
}

type SetCaptionsOp = Extract<EditOp, { op: 'setCaptions' }>

/**
 * Turn captions on or off and change how they look. Creates the caption track the first time.
 * Switching mode throws away hand edits (the cues have to be regrouped); turning captions off keeps
 * the cues so turning them back on is instant.
 */
export function setCaptions(p: Draft<Project>, op: SetCaptionsOp): void {
  if (op.highlightColor !== undefined && !Color.safeParse(op.highlightColor).success)
    throw new EditError(`highlight colour ${op.highlightColor} should look like #ffe600`)
  let cap = p.captions[0]
  if (!cap) {
    const track: CaptionTrack = {
      id: newId('cap'),
      enabled: op.enabled,
      mode: op.mode ?? 'word',
      style: { ...CAPTION_STYLE },
      highlightColor: DEFAULT_HIGHLIGHT,
      y: 0.72,
      maxWordsPerCue: 3,
      animation: 'pop',
      manuallyEdited: false,
      cues: [],
    }
    p.captions.push(track)
    cap = p.captions[0]!
  }
  if (op.mode && op.mode !== cap.mode) {
    cap.mode = op.mode
    cap.manuallyEdited = false
  }
  cap.enabled = op.enabled
  if (op.style) Object.assign(cap.style, op.style)
  if (op.highlightColor !== undefined) cap.highlightColor = op.highlightColor
  if (op.y !== undefined) cap.y = op.y
  if (!cap.manuallyEdited) cap.cues = buildCaptionCues(p as Project, cap.mode, cap.maxWordsPerCue)
}
