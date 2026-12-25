import { z } from 'zod'
import { Color, patchOf } from './common'

export const TextStyle = z.object({
  fontFamily: z.string().default('Inter'),
  fontWeight: z.number().int().min(100).max(900).default(800),
  /** Font size as a fraction of the frame height, so styles survive aspect-ratio changes. */
  fontSize: z.number().positive().default(0.045),
  color: Color.default('#ffffff'),
  strokeColor: Color.optional(),
  strokeWidth: z.number().nonnegative().default(0),
  shadow: z.boolean().default(true),
  /** Box behind the text (e.g. the white "headline" bar). */
  backgroundColor: Color.optional(),
  backgroundPadding: z.number().nonnegative().default(0.012),
  backgroundRadius: z.number().nonnegative().default(0.01),
  align: z.enum(['left', 'center', 'right']).default('center'),
  uppercase: z.boolean().default(false),
  /** Max text width as a fraction of frame width. */
  maxWidth: z.number().min(0.1).max(1).default(0.86),
  lineHeight: z.number().positive().default(1.15),
})
export type TextStyle = z.infer<typeof TextStyle>

/** Some fields of a TextStyle, with no defaults filled in. */
export const TextStylePatch = patchOf(TextStyle)
export type TextStylePatch = z.infer<typeof TextStylePatch>

/** Position and look of a visual layer, relative to the frame. x/y are the layer centre in 0..1 frame coordinates. */
export const Transform = z.object({
  x: z.number().default(0.5),
  y: z.number().default(0.5),
  scale: z.number().positive().default(1),
  rotation: z.number().default(0), // degrees
  opacity: z.number().min(0).max(1).default(1),
})
export type Transform = z.infer<typeof Transform>

/** Some fields of a Transform, with no defaults filled in. */
export const TransformPatch = patchOf(Transform)
export type TransformPatch = z.infer<typeof TransformPatch>

export const DEFAULT_TRANSFORM: Transform = { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 }
