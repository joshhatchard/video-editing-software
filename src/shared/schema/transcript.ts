import { z } from 'zod'
import { Id, Seconds } from './common'

/** One spoken word. Times are SOURCE time within the media file. */
export const Word = z.object({
  text: z.string(),
  start: Seconds,
  end: Seconds,
  confidence: z.number().min(0).max(1).optional(),
})
export type Word = z.infer<typeof Word>

export const TranscriptSegment = z.object({
  start: Seconds,
  end: Seconds,
  text: z.string(),
  /** Indexes into Transcript.words. */
  wordStart: z.number().int().nonnegative(),
  wordEnd: z.number().int().nonnegative(), // exclusive
})
export type TranscriptSegment = z.infer<typeof TranscriptSegment>

export const Transcript = z.object({
  mediaId: Id,
  language: z.string(),
  model: z.string(),
  words: z.array(Word),
  segments: z.array(TranscriptSegment),
  createdAt: z.string(),
})
export type Transcript = z.infer<typeof Transcript>

export const TranscribeProgress = z.object({
  mediaId: Id,
  stage: z.enum(['extracting-audio', 'loading-model', 'transcribing', 'done', 'failed']),
  progress: z.number().min(0).max(1),
  message: z.string().optional(),
})
export type TranscribeProgress = z.infer<typeof TranscribeProgress>
