import type { TimeRange, Word } from '../schema'
import { round, subtractRanges } from './ranges'

const START_MARGIN = 0.03
const END_MARGIN = 0.12

/**
 * Whisper's word timings often run a word on through the pause after it (or start it early), so
 * consecutive words touch even where the speaker stopped. Trust the audio instead: cut each word's span
 * at measured silences and keep its longest piece (plus a small margin into the silence, for quiet
 * word edges). A word that sits entirely inside a "silence" (spoken
 * very quietly) keeps its span. Returns new word objects; text and order are unchanged.
 */
export function fitWordsToAudio(
  words: readonly Word[],
  silences: readonly TimeRange[],
  minPiece = 0.05,
): Word[] {
  if (!silences.length) return words.map((w) => ({ ...w }))
  return words.map((w) => {
    const pieces = subtractRanges({ start: w.start, end: w.end }, silences).filter(
      (p) => p.end - p.start >= minPiece,
    )
    if (!pieces.length) return { ...w }
    const best = pieces.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a))
    if (best.start === w.start && best.end === w.end) return { ...w }
    // Word endings ("f", "s", a released "t") and some onsets fall below the silence threshold: keep a
    // little of the silence on each trimmed side so the word isn't shortened past its quiet edge.
    const start = best.start > w.start ? Math.max(w.start, best.start - START_MARGIN) : best.start
    const end = best.end < w.end ? Math.min(w.end, best.end + END_MARGIN) : best.end
    return { ...w, start: round(start), end: round(end) }
  })
}
