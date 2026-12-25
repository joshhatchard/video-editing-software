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

/**
 * A "patch" version of an object schema: every field optional and WITHOUT its default. Use it for edit ops that
 * change some fields of an existing object. Plain `.partial()` keeps zod defaults, so parsing `{ color }` would
 * fill in every other field with its default and overwrite what the user had.
 */
export function patchOf<T extends z.ZodRawShape>(
  schema: z.ZodObject<T>,
): z.ZodType<Partial<z.output<z.ZodObject<T>>>> {
  const shape: Record<string, z.ZodType> = {}
  for (const [key, field] of Object.entries(schema.shape)) {
    const inner = field instanceof z.ZodDefault ? (field.unwrap() as z.ZodType) : (field as z.ZodType)
    shape[key] = inner.optional()
  }
  return z.object(shape).strict() as unknown as z.ZodType<Partial<z.output<z.ZodObject<T>>>>
}
