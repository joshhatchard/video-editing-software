import { z } from 'zod'

export const TtsVoice = z.object({
  id: z.string(),
  name: z.string(),
  language: z.string(),
  engine: z.enum(['macos-say', 'windows-sapi', 'espeak']),
})
export type TtsVoice = z.infer<typeof TtsVoice>

export const TtsRequest = z.object({
  text: z.string().min(1),
  voiceId: z.string().optional(),
  /** Words per minute; engine default when omitted. */
  rate: z.number().positive().optional(),
})
export type TtsRequest = z.infer<typeof TtsRequest>

export const TtsResult = z.object({ path: z.string(), duration: z.number().nonnegative() })
export type TtsResult = z.infer<typeof TtsResult>
