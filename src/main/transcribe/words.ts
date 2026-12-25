import type { TranscriptSegment, Word } from '@shared/schema'

/** One word as transformers.js returns it with `return_timestamps: 'word'`. Times are relative to the audio passed in. */
export interface AsrWordChunk {
  text: string
  timestamp: [number | null, number | null] | (number | null)[]
}

const round = (s: number): number => Math.round(s * 1000) / 1000

/**
 * Turn model word chunks into transcript words in SOURCE time: add the chunk offset, trim, drop empties, glue
 * punctuation-only pieces onto the word before, fill a missing end, and keep times inside the chunk and in order.
 */
export function toWords(chunks: AsrWordChunk[], offset: number, chunkDuration: number): Word[] {
  const words: Word[] = []
  const limit = offset + chunkDuration
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]!
    const text = c.text.trim()
    if (!text) continue
    const prev = words.at(-1)
    if (prev && /^[^\p{L}\p{N}]+$/u.test(text)) {
      prev.text += text
      continue
    }
    const nextStart = chunks[i + 1]?.timestamp[0]
    const rawStart = c.timestamp[0] ?? prev?.end ?? 0
    const rawEnd = c.timestamp[1] ?? nextStart ?? chunkDuration
    let start = Math.min(limit, Math.max(offset, offset + rawStart))
    if (prev && start < prev.end) start = prev.end
    const end = Math.min(limit, Math.max(start, offset + rawEnd))
    words.push({ text, start: round(start), end: round(end) })
  }
  return words
}

export interface SegmentOptions {
  /** Start a new segment after a pause this long (seconds). */
  maxGap?: number
  /** Start a new segment after this many words even without punctuation. */
  maxWords?: number
}

/** Group words into caption-friendly segments: split at sentence ends, long pauses, or very long runs. */
export function buildSegments(words: Word[], opts: SegmentOptions = {}): TranscriptSegment[] {
  const maxGap = opts.maxGap ?? 0.8
  const maxWords = opts.maxWords ?? 25
  const segments: TranscriptSegment[] = []
  let first = 0
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!
    const next = words[i + 1]
    const end =
      !next || /[.?!…]["')\]]*$/.test(w.text) || next.start - w.end > maxGap || i - first + 1 >= maxWords
    if (end) {
      const ws = words.slice(first, i + 1)
      segments.push({
        start: ws[0]!.start,
        end: w.end,
        text: ws.map((x) => x.text).join(' '),
        wordStart: first,
        wordEnd: i + 1,
      })
      first = i + 1
    }
  }
  return segments
}
