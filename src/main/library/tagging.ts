import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import type { LibraryItem, MediaKind } from '@shared/schema'
import { normalizeTags } from './search'
import type { LibraryStore } from './store'

const run = promisify(execFile)

/** What a tagger gets for one clip. Frame paths are JPEGs in a temp folder that is deleted afterwards. */
export interface TagInput {
  name: string
  fileName: string
  kind: MediaKind
  duration: number
  framePaths: string[]
  spokenText?: string
  /** Tags the user already gave it, so the model doesn't repeat them. */
  existingTags: string[]
}

export const TagReply = z.object({
  tags: z.array(z.string().min(1).max(40)).max(12),
  description: z.string().max(240),
})
export type TagReply = z.infer<typeof TagReply>

/**
 * Anything that can look at a clip and suggest tags. The AI providers (WS6) supply one per adapter; tests and
 * offline use get the mock or the file-name tagger.
 */
export interface ClipTagger {
  readonly id: string
  tag(input: TagInput, signal?: AbortSignal): Promise<TagReply>
}

export const TAG_SYSTEM_PROMPT = `You tag short reaction clips, memes, b-roll and sound effects for a video editor's personal library.
Another AI later picks clips from this library to cut into a vertical reel right after a joke or a reaction, using only your tags and description.
Look at the frames in order. Reply with JSON only: {"tags": string[], "description": string}.
- tags: 3 to 8 short lower-case words or phrases: the emotion or reaction (shock, awkward, smug, crying laughing), what happens (slow clap, stares at camera, falls over), and when it fits (after a bad joke, plot twist, fail). No hashtags, no names of real people, no film or show titles.
- description: one sentence, under 25 words, saying what happens and when it lands, like "Man stares blankly at the camera; fits an awkward silence after a bad take."
- Describe only what is visible or audible. If the frames are unclear, say less rather than guess.`

/** The user turn for a tagger: the facts about the clip. Frames are attached separately by the adapter. */
export function buildTagPrompt(input: TagInput): string {
  return JSON.stringify({
    fileName: input.fileName,
    kind: input.kind,
    durationSeconds: Math.round(input.duration * 10) / 10,
    frames: input.framePaths.length,
    spokenText: input.spokenText || undefined,
    tagsAlreadyGiven: input.existingTags.length ? input.existingTags : undefined,
  })
}

export const tagReplyJsonSchema = (): unknown => z.toJSONSchema(TagReply)

/** Pulls the JSON out of model output (fences and prose tolerated) and validates it. */
export function parseTagReply(raw: string): TagReply {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/)
  const candidate = fenced?.[1] ?? raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)
  const parsed = TagReply.parse(JSON.parse(candidate))
  return { tags: normalizeTags(parsed.tags).slice(0, 8), description: parsed.description.trim() }
}

const STOP = new Set(
  'a an and the of to in on at for with by from clip clips meme memes video final copy edit new mp4 mov img vid trim'.split(
    ' ',
  ),
)

/** Words from a file name worth keeping as tags: "Guy_staring-blankly (1).mp4" -> ["guy", "staring", "blankly"]. */
export function fileNameWords(fileName: string): string[] {
  return normalizeTags(
    basename(fileName, extname(fileName))
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  )
}

/** No AI needed: tags from the file name, no description (it won't invent what it can't see). */
export const fileNameTagger: ClipTagger = {
  id: 'filename',
  tag: async (input) => ({ tags: fileNameWords(input.fileName), description: '' }),
}

/** Deterministic stand-in for tests and CUTROOM_AI=mock: file-name words plus a canned description. */
export const mockTagger: ClipTagger = {
  id: 'mock',
  tag: async (input) => ({
    tags: normalizeTags([...fileNameWords(input.fileName), input.kind === 'audio' ? 'sound' : 'reaction']),
    description: `${input.kind === 'audio' ? 'Sound' : 'Clip'} of ${input.name}; ${input.framePaths.length} frames looked at.`,
  }),
}

export type FrameExtractor = (
  path: string,
  kind: MediaKind,
  duration: number,
  outDir: string,
) => Promise<string[]>

/** A few stills spread through the clip (one for a picture), 384 px wide, so the model sees what happens. */
export function makeFrameExtractor(ffmpeg: string, count = 3): FrameExtractor {
  return async (path, kind, duration, outDir) => {
    if (kind === 'audio') return []
    const times = kind === 'image' || duration <= 0 ? [0] : spreadTimes(duration, count)
    const out: string[] = []
    for (const [i, t] of times.entries()) {
      const file = join(outDir, `frame-${i + 1}.jpg`)
      await run(ffmpeg, [
        '-v',
        'error',
        '-y',
        '-ss',
        t.toFixed(3),
        '-i',
        path,
        '-frames:v',
        '1',
        '-vf',
        'scale=384:-2',
        '-q:v',
        '5',
        file,
      ])
      out.push(file)
    }
    return out
  }
}

/** Times at 15%, 50% and 85% (for 3) of the clip, never past its last frame. */
export function spreadTimes(duration: number, count: number): number[] {
  if (count <= 1) return [duration / 2]
  return Array.from({ length: count }, (_, i) => {
    const f = 0.15 + (0.7 * i) / (count - 1)
    return Math.max(0, Math.min(duration - 0.05, duration * f))
  })
}

export interface AutoTagDeps {
  tagger: ClipTagger
  extractFrames?: FrameExtractor
  signal?: AbortSignal
}

/**
 * Tags each item: frames -> tagger -> merge. Suggested tags are added after the user's own (theirs are never
 * removed), and the description is filled only when the user left it empty. One clip failing doesn't stop the rest.
 */
export async function autoTagItems(
  store: LibraryStore,
  ids: string[],
  deps: AutoTagDeps,
): Promise<LibraryItem[]> {
  const out: LibraryItem[] = []
  for (const id of ids) {
    if (deps.signal?.aborted) break
    let item: LibraryItem
    try {
      item = await store.get(id)
    } catch {
      continue
    }
    const dir = await mkdtemp(join(tmpdir(), 'cutroom-tag-'))
    try {
      const frames = deps.extractFrames
        ? await deps.extractFrames(item.path, item.kind, item.duration, dir).catch(() => [])
        : []
      const reply = await deps.tagger.tag(
        {
          name: item.name,
          fileName: basename(item.path),
          kind: item.kind,
          duration: item.duration,
          framePaths: frames,
          spokenText: item.spokenText,
          existingTags: item.tags,
        },
        deps.signal,
      )
      out.push(await store.update(id, mergeSuggestion(item, reply)))
    } catch {
      // leave this one as it was
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }
  return out
}

export function mergeSuggestion(
  item: LibraryItem,
  reply: TagReply,
): { tags: string[]; description?: string } {
  const tags = normalizeTags([...item.tags, ...reply.tags])
  return item.description.trim() || !reply.description.trim()
    ? { tags }
    : { tags, description: reply.description }
}
