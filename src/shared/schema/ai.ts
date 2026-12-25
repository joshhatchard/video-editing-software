import { z } from 'zod'
import { AnalysisResult } from './analysis'
import { EditList } from './editlist'
import { LibraryItem } from './media'

export const AiProviderId = z.enum(['claude-code', 'codex', 'anthropic-api', 'mock'])
export type AiProviderId = z.infer<typeof AiProviderId>

export const AiProviderStatus = z.object({
  id: AiProviderId,
  label: z.string(),
  available: z.boolean(),
  /** Shown when unavailable, e.g. "Claude Code isn't installed. Install it, then sign in in a terminal." */
  detail: z.string().optional(),
  version: z.string().optional(),
})
export type AiProviderStatus = z.infer<typeof AiProviderStatus>

export const AiSettings = z.object({
  provider: AiProviderId.default('claude-code'),
  /** Optional path override for the CLI binary. */
  binaryPath: z.string().optional(),
  model: z.string().optional(),
  /** Only used by 'anthropic-api'. Stored by the main process, never sent to the renderer after saving. */
  hasApiKey: z.boolean().default(false),
})
export type AiSettings = z.infer<typeof AiSettings>

/** One-click edit recipes. The AI also runs `auto` without being told anything. */
export const AiPresetId = z.enum([
  'auto', // find the good parts, cut mistakes, add captions + headline
  'tighten', // silences, fillers, stutters only
  'retakes', // keep only the best take of repeated lines
  'memeify', // add meme cutaways from the library at punchlines
  'captions', // add word-by-word captions
  'punchy', // add zoom punches / flashes on beats and emphasis words
])
export type AiPresetId = z.infer<typeof AiPresetId>

export const ChatMessage = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant', 'system']),
  text: z.string(),
  createdAt: z.string(),
  /** Assistant messages that changed the project carry the edit list so the UI can show and undo it. */
  editList: EditList.optional(),
  applied: z.boolean().optional(),
})
export type ChatMessage = z.infer<typeof ChatMessage>

export const AiEditRequest = z.object({
  requestId: z.string(),
  instruction: z.string(),
  preset: AiPresetId.optional(),
  /** Project JSON (full) — adapters build the prompt from it plus transcripts and suggestions. */
  projectJson: z.string(),
  history: z.array(ChatMessage),
  /** Resume this provider session if set (multi-turn chat). */
  sessionId: z.string().optional(),
  /** Cut suggestions the renderer already got from `analysis.run`, so the AI can use them. */
  analysis: z.array(AnalysisResult).optional(),
  /** The meme/b-roll library the AI may pick cutaways from (from `library.list`). Only these fields are sent to the model. */
  library: z
    .array(
      LibraryItem.pick({ id: true, name: true, tags: true, description: true, duration: true, role: true }),
    )
    .optional(),
})
export type AiEditRequest = z.infer<typeof AiEditRequest>

export const AiEditResponse = z.object({
  requestId: z.string(),
  message: z.string(),
  editList: EditList.nullable(),
  provider: AiProviderId,
  durationMs: z.number().nonnegative().optional(),
  /** Store in project.aiSession so the next turn resumes the same conversation. */
  sessionId: z.string().optional(),
})
export type AiEditResponse = z.infer<typeof AiEditResponse>

export const AiEvent = z.discriminatedUnion('type', [
  z.object({ type: z.literal('status'), requestId: z.string(), text: z.string() }),
  z.object({ type: z.literal('delta'), requestId: z.string(), text: z.string() }),
  z.object({ type: z.literal('error'), requestId: z.string(), error: z.string() }),
])
export type AiEvent = z.infer<typeof AiEvent>
