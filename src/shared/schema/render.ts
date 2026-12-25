import { z } from 'zod'
import { Id } from './common'

export const ExportPreset = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().positive(),
  /** x264 constant rate factor: lower is better quality. */
  crf: z.number().int().min(0).max(51).default(20),
  audioBitrateKbps: z.number().int().positive().default(192),
  container: z.literal('mp4').default('mp4'),
})
export type ExportPreset = z.infer<typeof ExportPreset>

export const RenderStatus = z.enum([
  'queued',
  'rendering-frames',
  'mixing-audio',
  'encoding',
  'done',
  'failed',
  'cancelled',
])
export type RenderStatus = z.infer<typeof RenderStatus>

export const RenderJob = z.object({
  id: Id,
  projectId: Id,
  outputPath: z.string(),
  preset: ExportPreset,
  status: RenderStatus,
  progress: z.number().min(0).max(1),
  error: z.string().optional(),
  startedAt: z.string().optional(),
  finishedAt: z.string().optional(),
})
export type RenderJob = z.infer<typeof RenderJob>
