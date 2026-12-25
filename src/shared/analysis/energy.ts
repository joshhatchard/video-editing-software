import type { CutReason, CutSuggestion, TimeRange } from '../schema'
import { round } from './ranges'

/** Loudness over time: `db[i]` is the level (dBFS) of the slice starting at `i * step` seconds. */
export type Envelope = { step: number; db: ArrayLike<number> }

/** Cuts whose edges come from transcript timings, which can be off by a tenth of a second. */
const WORD_BASED: ReadonlySet<CutReason> = new Set(['filler', 'stutter', 'retake'])

/**
 * The quietest moment within `maxShift` of `t`: the middle of the quiet stretch (within 3 dB of the
 * minimum) that holds the minimum, so the edge lands in the gap between words rather than on a word's
 * first or last consonant. Returns `t` when there's no audio there.
 */
export function quietestNear(env: Envelope, t: number, maxShift: number): number {
  const n = env.db.length
  const lo = Math.max(0, Math.floor((t - maxShift) / env.step))
  const hi = Math.min(n - 1, Math.ceil((t + maxShift) / env.step))
  if (hi <= lo) return t
  let min = Infinity
  let at = -1
  for (let i = lo; i <= hi; i++) {
    const v = env.db[i]!
    // Prefer the slice nearest the original edge among equally quiet ones.
    if (
      v < min - 1e-9 ||
      (Math.abs(v - min) < 1e-9 && Math.abs(i - t / env.step) < Math.abs(at - t / env.step))
    ) {
      min = v
      at = i
    }
  }
  if (at < 0) return t
  let max = -Infinity
  for (let i = lo; i <= hi; i++) max = Math.max(max, env.db[i]!)
  if (max - min < 3) return t // flat: nothing to aim for
  let a = at
  let b = at
  while (a - 1 >= lo && env.db[a - 1]! <= min + 3) a--
  while (b + 1 <= hi && env.db[b + 1]! <= min + 3) b++
  return round(((a + b + 1) / 2) * env.step)
}

/**
 * Move the edges of transcript-based cuts (fillers, stutters, retakes) to where the audio says the gap
 * between words really is, so a transcriber's timing errors don't clip the neighbouring words:
 * - if a measured silence lies within `maxShift` of the edge, the edge goes `padding` inside it
 *   (just after the kept word before a cut, just before the kept word after it);
 * - otherwise (fast speech with no real pause) it goes to the quietest moment within `maxShift / 2`.
 * Edges at the start or end of the file stay put. A cut that would collapse keeps its original edges.
 */
export function snapCutsToQuiet(
  cuts: readonly CutSuggestion[],
  env: Envelope | undefined,
  opts: { maxShift?: number; duration?: number; silences?: readonly TimeRange[]; padding?: number } = {},
): CutSuggestion[] {
  const silences = opts.silences ?? []
  if ((!env || !env.db.length) && !silences.length) return [...cuts]
  const maxShift = opts.maxShift ?? 0.12
  const pad = opts.padding ?? 0.06
  const near = (t: number): TimeRange | undefined =>
    silences
      .filter((r) => r.end - r.start >= 2 * pad && r.start - maxShift <= t && r.end + maxShift >= t)
      .sort((a, b) => dist(a, t) - dist(b, t))[0]
  const snap = (t: number, side: 'start' | 'end'): number => {
    const sil = near(t)
    if (sil) return round(side === 'start' ? sil.start + pad : sil.end - pad)
    return env && env.db.length ? quietestNear(env, t, maxShift / 2) : t
  }
  return cuts.map((c) => {
    if (!WORD_BASED.has(c.reason)) return c
    const start = c.sourceStart <= 0.001 ? c.sourceStart : snap(c.sourceStart, 'start')
    const atEnd = opts.duration !== undefined && c.sourceEnd >= opts.duration - 0.001
    const end = atEnd ? c.sourceEnd : snap(c.sourceEnd, 'end')
    if (end - start < 0.05) return c
    return { ...c, sourceStart: start, sourceEnd: end }
  })
}

const dist = (r: TimeRange, t: number): number => (t < r.start ? r.start - t : t > r.end ? t - r.end : 0)
