import { z } from 'zod'
import {
  EditList,
  type AiPresetId,
  type AnalysisResult,
  type ChatMessage,
  type LibraryItem,
  type Project,
} from '../schema'

/**
 * Everything an AI provider needs, independent of which provider runs it.
 * Adapters (src/main/ai/*) turn this into a CLI call or API request.
 */
export interface AiContext {
  project: Project
  analysis: AnalysisResult[]
  library: Pick<LibraryItem, 'id' | 'name' | 'tags' | 'description' | 'duration' | 'role'>[]
  history: ChatMessage[]
  instruction: string
  preset?: AiPresetId
}

/** The JSON the model must return. `editList` is null when it only answers a question. */
export const AiReply = z.object({ message: z.string(), editList: EditList.nullable() })
export type AiReply = z.infer<typeof AiReply>

export const aiReplyJsonSchema = (): unknown => z.toJSONSchema(AiReply, { io: 'input' })

export const PRESET_INSTRUCTIONS: Record<AiPresetId, string> = {
  auto: 'Make this a finished viral reel: keep only the good parts, cut silences, filler words, stutters and failed takes (keep the best take), add word-by-word captions, put the brief as the headline at the top, and add a few meme cutaways from the library where they land a joke. Keep it tight.',
  tighten: 'Cut silences, filler words and stutters. Do not remove whole sentences.',
  retakes: 'Find lines the speaker repeated and keep only the best take of each.',
  memeify:
    'Add short meme cutaways (0.6–2s) from the library at punchlines or reactions. Use only library items listed.',
  captions: 'Turn on word-by-word captions.',
  punchy:
    'Add zoom punches or flashes on emphasis words and at cuts. Do not overdo it: at most one every 3 seconds.',
}

export const SYSTEM_PROMPT = `You are the editor inside a desktop video editing app for short vertical reels.
You receive the project (tracks, clips, media), transcripts with word timings in SOURCE seconds, automatic cut suggestions, and the user's meme library.
Reply with JSON only, matching the schema: {"message": string, "editList": {"summary": string, "ops": [...]}|null}.
Rules:
- Use only ids that appear in the input. Never invent media, clips or library items.
- To remove words or mistakes, prefer {"op":"cutSource"} with mediaId and source times taken from word timings; pad 0.03s so words are not clipped.
- Every op should carry a short "reason" the user will read.
- If the user only asks a question, answer in "message" and set "editList" to null.
- If the user's request is unclear, make the sensible choice and say what you chose in "message".`

/** Compact, model-friendly view of the project. Keeps token use down for long footage. */
export function buildUserPrompt(ctx: AiContext): string {
  const p = ctx.project
  const transcripts = Object.values(p.transcripts).map((t) => ({
    mediaId: t.mediaId,
    words: t.words.map((w) => [w.text, round(w.start), round(w.end)]),
  }))
  const payload = {
    instruction: ctx.preset
      ? `${PRESET_INSTRUCTIONS[ctx.preset]}\n${ctx.instruction}`.trim()
      : ctx.instruction,
    brief: p.brief,
    settings: p.settings,
    media: p.media.map(({ id, kind, role, name, duration }) => ({ id, kind, role, name, duration })),
    tracks: p.tracks.map((t) => ({
      id: t.id,
      kind: t.kind,
      main: t.main,
      clips: t.clips.map((c) =>
        c.type === 'media'
          ? {
              id: c.id,
              mediaId: c.mediaId,
              start: round(c.start),
              duration: round(c.duration),
              sourceIn: round(c.sourceIn),
              speed: c.speed,
            }
          : { id: c.id, text: c.text, role: c.role, start: round(c.start), duration: round(c.duration) },
      ),
    })),
    transitions: p.transitions.map(({ id, type, fromClipId, toClipId }) => ({
      id,
      type,
      fromClipId,
      toClipId,
    })),
    captions: p.captions.map(({ enabled, mode }) => ({ enabled, mode })),
    transcriptWordsFormat: '[text, startSec, endSec] in source time',
    transcripts,
    suggestions: ctx.analysis.flatMap((a) =>
      a.suggestions.map(({ mediaId, sourceStart, sourceEnd, reason, note }) => ({
        mediaId,
        sourceStart,
        sourceEnd,
        reason,
        note,
      })),
    ),
    library: ctx.library,
    recentChat: ctx.history.slice(-8).map(({ role, text }) => ({ role, text })),
  }
  return JSON.stringify(payload)
}

/** Pull the JSON reply out of model output (tolerates ```json fences and leading prose). */
export function parseAiReply(raw: string): AiReply {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/)
  const candidate = fenced?.[1] ?? raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)
  return AiReply.parse(JSON.parse(candidate))
}

const round = (n: number): number => Math.round(n * 1000) / 1000
