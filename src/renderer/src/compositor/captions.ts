import type { CaptionCue, CaptionTrack } from '@shared/schema'
import type { DrawContext } from './types'
import { drawTextBlock, textAnimState, tokenize } from './text'
import { clamp, easeOutCubic } from './math'

/** The cue on screen at `time` (cues are sorted and non-overlapping; binary search keeps long reels cheap). */
export function activeCue(cues: CaptionCue[], time: number): CaptionCue | undefined {
  let lo = 0
  let hi = cues.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const c = cues[mid]!
    if (time < c.start) hi = mid - 1
    else if (time >= c.end) lo = mid + 1
    else return c
  }
  return undefined
}

/**
 * Index of the word being spoken at `time`. Between words the last spoken word stays lit, so the highlight
 * doesn't flicker off during short pauses. -1 before the first word starts.
 */
export function activeWordIndex(cue: CaptionCue, time: number): number {
  let idx = -1
  for (let i = 0; i < cue.words.length; i++) {
    if (cue.words[i]!.start <= time) idx = i
    else break
  }
  return idx
}

/** A word made only of emoji (and joiners/variation selectors). */
export const isEmojiWord = (w: string): boolean =>
  /^(?:\p{Extended_Pictographic}|\u200d|\ufe0f|\p{Emoji_Modifier})+$/u.test(w)

/** Emoji land big once spoken: a springy 60% bump settling to 25% larger than the words around them. */
export const emojiPopScale = (sinceStart: number): number =>
  1.25 + 0.35 * (1 - easeOutCubic(clamp(sinceStart / 0.2)))

/** Word-mode pop on the active word: a quick 14% bump at its onset settling to 6%. */
export const wordPopScale = (sinceWordStart: number): number =>
  1.06 + 0.08 * (1 - easeOutCubic(clamp(sinceWordStart / 0.15)))

/**
 * Draws one caption track at `dc.time`.
 * - `word` mode: the cue's few words, the spoken one in `highlightColor` with a small pop.
 * - `phrase` mode: the whole sentence, the spoken word coloured but not scaled.
 * Cues animate in with the track's `animation`. With `karaoke`, the highlight colour fills each word as it is
 * spoken and stays on words already said. Emoji words pop bigger once spoken, in any mode.
 */
export function drawCaptions(dc: DrawContext, track: CaptionTrack): void {
  if (!track.enabled) return
  const cue = activeCue(track.cues, dc.time)
  if (!cue) return
  // Word timings drive highlighting; if a cue has none, fall back to its text with no highlight.
  const hasWords = cue.words.length > 0
  const paragraphs = hasWords
    ? [cue.words.map((w) => (track.style.uppercase ? w.text.toUpperCase() : w.text)).filter(Boolean)]
    : tokenize(cue.text, track.style.uppercase)
  const totalChars = paragraphs.flat().reduce((n, w) => n + w.length, 0)
  if (!totalChars) return

  const anim = textAnimState(track.animation, 'none', dc.time - cue.start, cue.end - cue.start, totalChars)
  const active = hasWords ? activeWordIndex(cue, dc.time) : -1
  const activeStart = active >= 0 ? cue.words[active]!.start : 0
  const words = paragraphs[0] ?? []
  const wordScale = (i: number): number => {
    if (hasWords && i <= active && isEmojiWord(words[i] ?? ''))
      return emojiPopScale(dc.time - cue.words[i]!.start)
    if (track.mode === 'word' && i === active) return wordPopScale(dc.time - activeStart)
    return 1
  }
  const karaoke = track.animation === 'karaoke' && hasWords
  drawTextBlock(
    dc,
    paragraphs,
    track.style,
    { x: 0.5, y: track.y, scale: 1, rotation: 0, opacity: 1 },
    anim,
    {
      colorFor: (i) => (!karaoke && i === active ? track.highlightColor : track.style.color),
      scaleFor: wordScale,
      fill: karaoke
        ? {
            color: track.highlightColor,
            baseAlpha: 1,
            progressFor: (i) => {
              if (i < active) return 1
              if (i > active) return 0
              const w = cue.words[i]!
              return clamp((dc.time - w.start) / Math.max(w.end - w.start, 0.05))
            },
          }
        : undefined,
    },
  )
}
