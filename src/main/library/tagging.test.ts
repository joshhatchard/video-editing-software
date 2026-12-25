import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryItem } from '@shared/schema'
import { LibraryStore } from './store'
import {
  autoTagItems,
  buildTagPrompt,
  fileNameTagger,
  fileNameWords,
  mergeSuggestion,
  mockTagger,
  parseTagReply,
  spreadTimes,
  tagReplyJsonSchema,
  type ClipTagger,
} from './tagging'

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cutroom-tagging-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

const store = () =>
  new LibraryStore({
    dir: join(root, 'data'),
    probe: async (p) =>
      p.endsWith('.mp3')
        ? { kind: 'audio', duration: 1, hasAudio: true }
        : { kind: 'video', duration: 3, width: 720, height: 1280, hasAudio: true },
    now: () => '2026-12-25T00:00:00.000Z',
  })

async function clip(name: string): Promise<string> {
  const p = join(root, name)
  await writeFile(p, 'x')
  return p
}

describe('file names', () => {
  it('keeps the useful words', () => {
    expect(fileNameWords('/x/Guy_staring-blankly (1).mp4')).toEqual(['guy', 'staring', 'blankly'])
    expect(fileNameWords('shockedCatReaction_final.mov')).toEqual(['shocked', 'cat', 'reaction'])
    expect(fileNameWords('IMG_0042.mp4')).toEqual([])
  })
})

describe('prompt and reply', () => {
  it('sends the facts, not the frames', () => {
    const p = JSON.parse(
      buildTagPrompt({
        name: 'cat',
        fileName: 'cat.mp4',
        kind: 'video',
        duration: 2.345,
        framePaths: ['/a.jpg', '/b.jpg'],
        existingTags: [],
      }),
    )
    expect(p).toEqual({ fileName: 'cat.mp4', kind: 'video', durationSeconds: 2.3, frames: 2 })
  })
  it('parses fenced JSON and tidies tags', () => {
    const r = parseTagReply(
      'Sure:\n```json\n{"tags":["Shock","#shock","Wide Eyes"],"description":" Cat looks shocked. "}\n```',
    )
    expect(r).toEqual({ tags: ['shock', 'wide eyes'], description: 'Cat looks shocked.' })
  })
  it('rejects replies that are not the schema', () => {
    expect(() => parseTagReply('{"tags":"shock"}')).toThrow()
    expect(() => parseTagReply('no json here')).toThrow()
  })
  it('exposes a JSON schema for the CLIs', () => {
    expect(tagReplyJsonSchema()).toMatchObject({ type: 'object', required: ['tags', 'description'] })
  })
})

describe('mergeSuggestion', () => {
  const item = { tags: ['funny'], description: '' } as unknown as LibraryItem
  it('adds tags after the user’s and fills an empty description', () => {
    expect(mergeSuggestion(item, { tags: ['shock', 'funny'], description: 'Cat jumps.' })).toEqual({
      tags: ['funny', 'shock'],
      description: 'Cat jumps.',
    })
  })
  it('never overwrites the user’s description', () => {
    expect(
      mergeSuggestion({ ...item, description: 'mine' } as LibraryItem, { tags: [], description: 'theirs' }),
    ).toEqual({ tags: ['funny'] })
  })
})

describe('spreadTimes', () => {
  it('spreads frames through the clip', () => {
    expect(spreadTimes(10, 3)).toEqual([1.5, 5, 8.5])
    expect(spreadTimes(10, 1)).toEqual([5])
    expect(Math.max(...spreadTimes(0.1, 3))).toBeLessThanOrEqual(0.05)
  })
})

describe('autoTagItems', () => {
  it('tags clips with frames and keeps what the user wrote', async () => {
    const s = store()
    const [a] = await s.add([await clip('shocked_cat.mp4')], { tags: ['funny'], description: 'my words' })
    const [b] = await s.add([await clip('slow-clap.mp4')])
    const extractFrames = vi.fn(async (_p: string, _k: string, _d: number, dir: string) => {
      const f = join(dir, 'frame-1.jpg')
      await writeFile(f, 'jpg')
      return [f]
    })
    const out = await autoTagItems(s, [a!.id, b!.id], { tagger: mockTagger, extractFrames })
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ tags: ['funny', 'shocked', 'cat', 'reaction'], description: 'my words' })
    expect(out[1]).toMatchObject({ tags: ['slow', 'clap', 'reaction'] })
    expect(out[1]!.description).toMatch(/1 frames looked at/)
    // the temp frame folder is cleaned up
    const dir = extractFrames.mock.calls[0]![3]
    expect(existsSync(dir)).toBe(false)
  })

  it('skips missing ids and clips the tagger fails on, and carries on', async () => {
    const s = store()
    const [a] = await s.add([await clip('one.mp4')])
    const [b] = await s.add([await clip('boom.mp3')])
    const flaky: ClipTagger = {
      id: 'flaky',
      tag: async (input) => {
        if (input.kind === 'video') throw new Error('model said no')
        return { tags: ['boom'], description: 'A loud boom.' }
      },
    }
    const out = await autoTagItems(s, ['lib_gone', a!.id, b!.id], { tagger: flaky })
    expect(out.map((i) => i.id)).toEqual([b!.id])
    expect((await s.get(a!.id)).tags).toEqual([])
  })

  it('stops when cancelled', async () => {
    const s = store()
    const [a] = await s.add([await clip('one.mp4')])
    const ac = new AbortController()
    ac.abort()
    expect(await autoTagItems(s, [a!.id], { tagger: mockTagger, signal: ac.signal })).toEqual([])
  })

  it('the file-name tagger never invents a description', async () => {
    const s = store()
    const [a] = await s.add([await clip('awkward_silence.mp4')])
    const [out] = await autoTagItems(s, [a!.id], { tagger: fileNameTagger })
    expect(out).toMatchObject({ tags: ['awkward', 'silence'], description: '' })
  })
})

describe('real ffmpeg frames', async () => {
  const { execFileSync } = await import('node:child_process')
  const ffmpeg = (await import('ffmpeg-static')).default as unknown as string | null
  const { makeFrameExtractor } = await import('./tagging')
  const ok = !!ffmpeg && existsSync(ffmpeg)
  it.skipIf(!ok)(
    'pulls three stills from a generated clip',
    async () => {
      const file = join(root, 'pattern.mp4')
      execFileSync(ffmpeg!, [
        '-v',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc=duration=2:size=128x224:rate=10',
        '-pix_fmt',
        'yuv420p',
        file,
      ])
      const frames = await makeFrameExtractor(ffmpeg!)(file, 'video', 2, root)
      expect(frames).toHaveLength(3)
      expect(frames.every((f) => existsSync(f))).toBe(true)
      expect(await makeFrameExtractor(ffmpeg!)(file, 'audio', 2, root)).toEqual([])
    },
    30_000,
  )
})
