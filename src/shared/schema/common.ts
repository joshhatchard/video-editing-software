import { z } from 'zod'

/** All times are in seconds (float). "Timeline time" is position in the edit; "source time" is position inside a media file. */
export const Seconds = z.number().finite().nonnegative()
export const Id = z.string().min(1)
export type Id = z.infer<typeof Id>

export const TimeRange = z.object({ start: Seconds, end: Seconds })
export type TimeRange = z.infer<typeof TimeRange>

export const Color = z
  .string()
  .regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/, 'hex colour like #ffffff or #ffffffcc')
