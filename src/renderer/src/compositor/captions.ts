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

/** Word-mode pop on the active word: a quick 14% bump at its onset settling to 6%. */
export const wordPopScale = (sinceWordStart: number): number =>
  1.06 + 0.08 * (1 - easeOutCubic(clamp(sinceWordStart / 0.15)))

/**
 * Draws one caption track at `dc.time`.
 * - `word` mode: the cue's few words, the spoken one in `highlightColor` with a small pop.
 * - `phrase` mode: the whole sentence, the spoken word coloured but not scaled.
 * Cues animate in with the track's `animation`.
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
  drawTextBlock(
    dc,
    paragraphs,
    track.style,
    { x: 0.5, y: track.y, scale: 1, rotation: 0, opacity: 1 },
    anim,
    {
      colorFor: (i) => (i === active ? track.highlightColor : track.style.color),
      scaleFor:
        track.mode === 'word' ? (i) => (i === active ? wordPopScale(dc.time - activeStart) : 1) : undefined,
    },
  )
}
