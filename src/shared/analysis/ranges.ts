import type { TimeRange, Word } from '../schema'

export const round = (t: number): number => Math.round(t * 1000) / 1000

/** Sort and union overlapping (or touching within `gap`) ranges. */
export function unionRanges(ranges: readonly TimeRange[], gap = 0): TimeRange[] {
  const sorted = ranges.filter((r) => r.end > r.start).sort((a, b) => a.start - b.start)
  const out: TimeRange[] = []
  for (const r of sorted) {
    const last = out[out.length - 1]
    if (last && r.start <= last.end + gap) last.end = Math.max(last.end, r.end)
    else out.push({ start: r.start, end: r.end })
  }
  return out
}

/** `range` minus every range in `holes` (holes may be unsorted/overlapping). */
export function subtractRanges(range: TimeRange, holes: readonly TimeRange[]): TimeRange[] {
  let pieces: TimeRange[] = [{ ...range }]
  for (const h of unionRanges(holes)) {
    if (h.end <= range.start || h.start >= range.end) continue
    const next: TimeRange[] = []
    for (const p of pieces) {
      if (h.end <= p.start || h.start >= p.end) next.push(p)
      else {
        if (h.start > p.start) next.push({ start: p.start, end: h.start })
        if (h.end < p.end) next.push({ start: h.end, end: p.end })
      }
    }
    pieces = next
  }
  return pieces
}

/** Total length of the overlap between `range` and the (possibly overlapping) `others`. */
export function overlapLength(range: TimeRange, others: readonly TimeRange[]): number {
  let total = 0
  for (const o of unionRanges(others)) {
    const s = Math.max(range.start, o.start)
    const e = Math.min(range.end, o.end)
    if (e > s) total += e - s
  }
  return total
}

/**
 * Source range that removes words[from..to) (inclusive of the pauses around them) while leaving
 * `padding` of breathing room after the previous kept word and before the next one, so the cut never
 * clips speech. Always covers at least the removed words themselves.
 */
export function rangeRemovingWords(
  words: readonly Word[],
  from: number,
  to: number,
  padding: number,
): TimeRange {
  const first = words[from]!
  const last = words[to - 1]!
  const prev = words[from - 1]
  const next = words[to]
  // Leave room for the neighbours, but never more than half the gap so short gaps still close up.
  const startPad = prev ? Math.min(padding, Math.max(0, first.start - prev.end) / 2) : 0
  const endPad = next ? Math.min(padding, Math.max(0, next.start - last.end) / 2) : 0
  const start = prev ? Math.min(first.start, prev.end + startPad) : first.start
  const end = next ? Math.max(last.end, next.start - endPad) : last.end
  return { start: round(start), end: round(end) }
}
