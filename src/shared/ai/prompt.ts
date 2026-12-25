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

/**
 * How short-form reels are cut. Written for the model, so it is direct and concrete. Kept separate from the
 * rules so presets and adapters can reuse it (the Codex CLI has no system prompt flag, so it prepends both).
 */
export const STYLE_GUIDE = `Viral short-form style guide (vertical 9:16 reels, TikTok/Reels/Shorts):
- Hook in the first 1–2 seconds. The video starts on the first spoken word: cut any dead air or "okay so" before it.
- Pace: no pause longer than about 0.3s survives. Cut silences, filler words (um, uh, like, you know), stutters and false starts.
- Retakes: when a line is said twice, keep the last complete, fluent take and cut the others.
- Captions: word-by-word captions ("word" mode, 2–3 words on screen, spoken word highlighted) unless the user asks otherwise.
- Headline: the user's caption (the brief) sits at the top for the whole video as role "headline". Don't change its wording.
- Meme cutaways: 0.6–2s clips from the library placed right after a punchline, a reaction or an awkward beat, as overlays (placement "overlay") so the voice keeps running. One every 4–8 seconds at most; never two in a row; never over the hook. Pick by the item's description and tags, and say in the reason why it fits.
- Emphasis: a zoomPunch or flash effect on a strong word or right at a hard cut. At most one every 3 seconds.
- Length: most reels land between 20 and 45 seconds. Never cut words the story needs just to be shorter.
- Music, if any: quiet (volume about 0.2) and ducked under speech.`

export const SYSTEM_PROMPT = `You are the editor inside a desktop video editing app for short vertical reels.
You receive the project (tracks, clips, media), transcripts with word timings in SOURCE seconds, automatic cut suggestions, and the user's meme library.
Reply with JSON only, matching the schema: {"message": string, "editList": {"summary": string, "ops": [...]}|null}.
Rules:
- Use only ids that appear in the input. Never invent media, clips or library items.
- To remove words or mistakes, prefer {"op":"cutSource"} with mediaId and source times taken from word timings; pad 0.03s so words are not clipped. Set "cause" (silence, filler, stutter, retake, mistake, off-topic, dead-air-start, dead-air-end).
- Cut suggestions are a starting point, already in source time. Use them when they are right; skip ones that would cut needed words.
- Ops apply in order. Times in later ops are TIMELINE seconds after earlier cuts, so put cuts first and compute overlay, text and effect times on the cut timeline (use the word timings minus everything cut before them).
- For a meme cutaway use {"op":"insertMedia","libraryItemId":<id from library>,"placement":"overlay","start":<timeline s>,"duration":<0.6–2>}.
- For captions use {"op":"setCaptions","enabled":true,"mode":"word"}. For the headline use {"op":"addText","role":"headline","text":<brief>,"start":0,"duration":<whole video>}.
- Every op carries a short "reason" the user will read (under 15 words, plain language, e.g. "Filler 'um' before the punchline").
- "message" is one or two friendly sentences saying what you did. "summary" is a short label like "12 cuts, captions, 2 memes".
- If the user only asks a question, answer in "message" and set "editList" to null.
- If the user's request is unclear, make the sensible choice and say what you chose in "message".

${STYLE_GUIDE}`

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
