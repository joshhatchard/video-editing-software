import type { AnalysisResult } from '@shared/schema'
import type { SpeechFixture } from './speechFixture'

/** Test-only: score a cut list against a speech fixture's ground truth. */
export type SpeechScore = {
  /** Words that should stay but a cut touches (beyond `tolerance`). */
  clipped: string[]
  /** Words that should go but survive. */
  missed: string[]
  /** Longest pause left between kept words after the cuts (seconds). */
  longestPause: number
  /** Kept text, in order. */
  kept: string
}

export function scoreCuts(fx: SpeechFixture, res: AnalysisResult, tolerance = 0.02): SpeechScore {
  const cuts = res.suggestions
  const cutLenWithin = (a: number, b: number): number =>
    cuts.reduce((sum, c) => sum + Math.max(0, Math.min(b, c.sourceEnd) - Math.max(a, c.sourceStart)), 0)
  const isCut = (w: { start: number; end: number }): boolean => {
    const mid = (w.start + w.end) / 2
    return cuts.some((c) => mid > c.sourceStart && mid < c.sourceEnd)
  }
  const clipped = fx.truth
    .filter((w) => w.keep && cutLenWithin(w.start, w.end) > tolerance)
    .map((w) => `${w.text}@${w.start}(${Math.round(cutLenWithin(w.start, w.end) * 1000)}ms)`)
  const missed = fx.truth.filter((w) => !w.keep && !isCut(w)).map((w) => `${w.text}@${w.start}`)
  const kept = fx.truth.filter((w) => !isCut(w))
  let longestPause = 0
  for (let i = 1; i < kept.length; i++) {
    const a = kept[i - 1]!.end
    const b = kept[i]!.start
    longestPause = Math.max(longestPause, b - a - cutLenWithin(a, b))
  }
  return {
    clipped,
    missed,
    longestPause: Math.round(longestPause * 1000) / 1000,
    kept: kept.map((w) => w.text).join(' '),
  }
}
