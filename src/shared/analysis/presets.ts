import type { AnalysisSettings } from '../schema'

/** How hard the auto-cut trims. */
export type CutAggressiveness = 'gentle' | 'normal' | 'tight'

export type CutPreset = {
  /** Settings to pass to `analysis.run`. */
  settings: Pick<AnalysisSettings, 'minSilence' | 'padding'>
  /**
   * Suggestions at or above this confidence are pre-selected (and what "Auto edit" applies). Lower ones
   * stay in the review list, unticked.
   */
  minConfidence: number
}

/**
 * - gentle: only clear pauses (over 0.6 s) and sure cuts; leaves a relaxed 0.12 s around speech.
 * - normal: the defaults; pauses over 0.35 s, 0.06 s around speech.
 * - tight: the fast reel style; pauses over 0.2 s, 0.04 s around speech, and also takes the less certain
 *   suggestions (sounds missing from the transcript, "like" said mid-sentence).
 *
 * Tuned on generated speech with room tone and transcript timing errors of up to 0.1 s: no preset clipped
 * a kept word (see src/main/analysis/speech.test.ts).
 */
export const CUT_PRESETS: Record<CutAggressiveness, CutPreset> = {
  gentle: { settings: { minSilence: 0.6, padding: 0.12 }, minConfidence: 0.75 },
  normal: { settings: { minSilence: 0.35, padding: 0.06 }, minConfidence: 0.6 },
  tight: { settings: { minSilence: 0.2, padding: 0.04 }, minConfidence: 0.4 },
}

/** Analysis settings for a preset, with any explicit overrides on top. */
export function presetSettings(
  level: CutAggressiveness,
  overrides: Partial<AnalysisSettings> = {},
): Partial<AnalysisSettings> {
  return { ...CUT_PRESETS[level].settings, ...overrides }
}
