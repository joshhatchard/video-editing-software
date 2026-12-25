import { z } from 'zod'
import { Id, Seconds } from './common'

export const MediaKind = z.enum(['video', 'audio', 'image'])
export type MediaKind = z.infer<typeof MediaKind>

/** What a file is for. Drives defaults (which track it lands on, whether the AI may use it as a meme cutaway). */
export const MediaRole = z.enum(['footage', 'meme', 'broll', 'music', 'voiceover', 'sfx'])
export type MediaRole = z.infer<typeof MediaRole>

/** A file referenced by a project. Paths are absolute on the user's machine. */
export const MediaAsset = z.object({
  id: Id,
  kind: MediaKind,
  role: MediaRole,
  path: z.string(),
  name: z.string(),
  duration: Seconds, // 0 for images
  width: z.number().int().nonnegative().optional(),
  height: z.number().int().nonnegative().optional(),
  fps: z.number().positive().optional(),
  hasAudio: z.boolean(),
  sizeBytes: z.number().int().nonnegative().optional(),
  /** 720p H.264 proxy for smooth preview (iPhone HEVC etc.), filled by the media pipeline. Export uses `path`. */
  proxyPath: z.string().optional(),
  /** Absolute path to a cached JPEG, filled by the media pipeline. */
  thumbnailPath: z.string().optional(),
  /** Absolute path to cached waveform peaks (JSON array of 0..1), filled by the media pipeline. */
  waveformPath: z.string().optional(),
  /** Id of the meme library item this came from, if any. */
  libraryItemId: Id.optional(),
  addedAt: z.string(), // ISO date
})
export type MediaAsset = z.infer<typeof MediaAsset>

/** Result of probing a file with ffprobe. */
export const ProbeResult = MediaAsset.pick({
  kind: true,
  duration: true,
  width: true,
  height: true,
  fps: true,
  hasAudio: true,
  sizeBytes: true,
}).extend({
  videoCodec: z.string().optional(),
  audioCodec: z.string().optional(),
  rotation: z.number().optional(),
})
export type ProbeResult = z.infer<typeof ProbeResult>

/**
 * The user's own reusable clip library (meme clips, b-roll, sfx). Lives outside any project,
 * in the app's user-data folder. Nothing is downloaded from the internet.
 */
export const LibraryItem = z.object({
  id: Id,
  path: z.string(),
  name: z.string(),
  kind: MediaKind,
  role: MediaRole,
  duration: Seconds,
  tags: z.array(z.string()),
  /** Free-text description the AI reads to decide when this clip fits ("guy staring blankly, awkward silence"). */
  description: z.string(),
  /** Optional transcript text of the clip's own audio. */
  spokenText: z.string().optional(),
  thumbnailPath: z.string().optional(),
  addedAt: z.string(),
  usageCount: z.number().int().nonnegative(),
})
export type LibraryItem = z.infer<typeof LibraryItem>

export const LibraryQuery = z.object({
  text: z.string().optional(),
  tags: z.array(z.string()).optional(),
  role: MediaRole.optional(),
  limit: z.number().int().positive().optional(),
})
export type LibraryQuery = z.infer<typeof LibraryQuery>
