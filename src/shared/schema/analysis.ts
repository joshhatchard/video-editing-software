import { z } from 'zod'
import { Id, Seconds } from './common'

/** Why a stretch of footage should go. */
export const CutReason = z.enum([
  'silence',
  'filler',
  'stutter',
  'retake',
  'mistake',
  'off-topic',
  'dead-air-start',
  'dead-air-end',
])
export type CutReason = z.infer<typeof CutReason>

/** A proposed removal, in SOURCE time of one media file. */
export const CutSuggestion = z.object({
  id: Id,
  mediaId: Id,
  sourceStart: Seconds,
  sourceEnd: Seconds,
  reason: CutReason,
  confidence: z.number().min(0).max(1),
  /** Human-readable note shown in the UI and to the AI ("repeated 'so today I' — kept the second take"). */
  note: z.string().optional(),
})
export type CutSuggestion = z.infer<typeof CutSuggestion>

/** Several attempts at the same line; `keep` is the index of the best take. */
export const RetakeGroup = z.object({
  takes: z.array(z.object({ sourceStart: Seconds, sourceEnd: Seconds, text: z.string() })),
  keep: z.number().int().nonnegative(),
})
export type RetakeGroup = z.infer<typeof RetakeGroup>

export const AnalysisSettings = z.object({
  /** Silences longer than this (seconds) are cut. */
  minSilence: z.number().positive().default(0.35),
  /** Audio below this level (dBFS) counts as silence. */
  silenceThresholdDb: z.number().default(-38),
  /** Padding kept on each side of speech after a cut (seconds), so words don't clip. */
  padding: z.number().nonnegative().default(0.06),
  fillerWords: z
    .array(z.string())
    .default(['um', 'uh', 'erm', 'ah', 'like', 'you know', 'i mean', 'sort of', 'kind of']),
  detectRetakes: z.boolean().default(true),
})
export type AnalysisSettings = z.infer<typeof AnalysisSettings>

export const AnalysisResult = z.object({
  mediaId: Id,
  /** Ranges in source time with no speech energy. */
  silences: z.array(z.object({ start: Seconds, end: Seconds })),
  suggestions: z.array(CutSuggestion),
  retakes: z.array(RetakeGroup),
  createdAt: z.string(),
})
export type AnalysisResult = z.infer<typeof AnalysisResult>
