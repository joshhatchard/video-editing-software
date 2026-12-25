import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryProbe } from './probe'
import { displayName, expandPaths, LibraryStore } from './store'

let root: string
let clips: string
let dataDir: string

const probeFor = (path: string): LibraryProbe => {
  if (path.endsWith('song.mp3')) return { kind: 'audio', duration: 95, hasAudio: true }
  if (path.endsWith('.mp3')) return { kind: 'audio', duration: 1.5, hasAudio: true }
  if (path.endsWith('.png')) return { kind: 'image', duration: 0, width: 100, height: 100, hasAudio: false }
  if (path.includes('broken')) throw new Error('not media')
  return { kind: 'video', duration: 3, width: 720, height: 1280, fps: 30, hasAudio: true }
}

function makeStore(extra: Partial<ConstructorParameters<typeof LibraryStore>[0]> = {}) {
  return new LibraryStore({
    dir: dataDir,
    probe: vi.fn(async (p: string) => probeFor(p)),
    makeThumbnail: async (_p, out) => writeFile(out, 'jpg'),
    now: () => '2026-12-25T00:00:00.000Z',
    ...extra,
  })
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'cutroom-lib-'))
  clips = join(root, 'My Memes')
  dataDir = join(root, 'data')
  await mkdir(join(clips, 'reactions'), { recursive: true })
  await writeFile(join(clips, 'shocked_cat.mp4'), 'x')
  await writeFile(join(clips, 'vine-boom.mp3'), 'x')
  await writeFile(join(clips, 'notes.txt'), 'x')
  await writeFile(join(clips, '.DS_Store'), 'x')
  await writeFile(join(clips, 'reactions', 'slow clap.mov'), 'x')
  await writeFile(join(clips, 'reactions', 'broken.mp4'), 'x')
  await writeFile(join(clips, 'face.png'), 'x')
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('displayName', () => {
  it('makes a readable name from a file name', () => {
    expect(displayName('/a/funny_cat-stare.mp4')).toBe('funny cat stare')
  })
})

describe('expandPaths', () => {
  it('walks folders, keeps media files, skips hidden and other files', async () => {
    const files = await expandPaths([clips])
    expect(files.map((f) => f.slice(clips.length + 1))).toEqual([
      'face.png',
      'reactions/broken.mp4',
      'reactions/slow clap.mov',
      'shocked_cat.mp4',
      'vine-boom.mp3',
    ])
  })
  it('ignores paths that do not exist', async () => {
    expect(await expandPaths([join(root, 'nope')])).toEqual([])
  })
})

describe('LibraryStore', () => {
  it('adds a folder, skipping unreadable files, with default roles and thumbnails', async () => {
    const store = makeStore()
    const added = await store.add([clips], { tags: ['Reaction'] })
    expect(added.map((i) => i.name).sort()).toEqual(['face', 'shocked cat', 'slow clap', 'vine boom'])
    const boom = added.find((i) => i.name === 'vine boom')!
    expect(boom).toMatchObject({
      kind: 'audio',
      role: 'sfx',
      duration: 1.5,
      tags: ['reaction'],
      usageCount: 0,
    })
    expect(boom.thumbnailPath).toBeUndefined()
    const cat = added.find((i) => i.name === 'shocked cat')!
    expect(cat.role).toBe('meme')
    expect(cat.id).toMatch(/^lib_/)
    expect(existsSync(cat.thumbnailPath!)).toBe(true)
  })

  it('persists to library.json and reloads', async () => {
    await makeStore().add([join(clips, 'shocked_cat.mp4')], { description: ' cat looks shocked ' })
    const json = JSON.parse(await readFile(join(dataDir, 'library.json'), 'utf8'))
    expect(json.version).toBe(1)
    const reloaded = await makeStore().list()
    expect(reloaded).toHaveLength(1)
    expect(reloaded[0]!.description).toBe('cat looks shocked')
  })

  it('does not duplicate a file added twice, but merges new tags', async () => {
    const store = makeStore()
    const [first] = await store.add([join(clips, 'shocked_cat.mp4')], { tags: ['shock'] })
    const [again] = await store.add([join(clips, 'shocked_cat.mp4')], { tags: ['cat', 'shock'] })
    expect(again!.id).toBe(first!.id)
    expect(again!.tags).toEqual(['shock', 'cat'])
    expect(await store.list()).toHaveLength(1)
  })

  it('searches what it stores', async () => {
    const store = makeStore()
    const [cat] = await store.add([join(clips, 'shocked_cat.mp4')])
    await store.add([join(clips, 'vine-boom.mp3')])
    await store.update(cat!.id, { tags: ['#Shock', 'reaction'] })
    expect((await store.list({ text: 'shock' })).map((i) => i.name)).toEqual(['shocked cat'])
    expect((await store.list({ role: 'sfx' })).map((i) => i.name)).toEqual(['vine boom'])
  })

  it('updates name, tags, description and role', async () => {
    const store = makeStore()
    const [cat] = await store.add([join(clips, 'shocked_cat.mp4')])
    const next = await store.update(cat!.id, {
      name: 'Cat!',
      tags: ['A', 'a'],
      description: ' d ',
      role: 'broll',
    })
    expect(next).toMatchObject({ name: 'Cat!', tags: ['a'], description: 'd', role: 'broll' })
    const blank = await store.update(cat!.id, { name: '   ' })
    expect(blank.name).toBe('Cat!')
  })

  it('rejects updates to unknown ids', async () => {
    await expect(makeStore().update('lib_nope', { name: 'x' })).rejects.toThrow(/no longer in your library/)
  })

  it('removes an item and its thumbnail but never the user file', async () => {
    const store = makeStore()
    const [cat] = await store.add([join(clips, 'shocked_cat.mp4')])
    await store.remove(cat!.id)
    expect(await store.list()).toEqual([])
    expect(existsSync(cat!.thumbnailPath!)).toBe(false)
    expect(existsSync(join(clips, 'shocked_cat.mp4'))).toBe(true)
    await expect(store.remove(cat!.id)).resolves.toBeUndefined()
  })

  it('turns an item into a MediaAsset and counts the use', async () => {
    const store = makeStore()
    const [cat] = await store.add([join(clips, 'shocked_cat.mp4')], { role: 'meme' })
    const asset = await store.toAsset(cat!.id)
    expect(asset).toMatchObject({
      kind: 'video',
      role: 'meme',
      path: join(clips, 'shocked_cat.mp4'),
      duration: 3,
      width: 720,
      height: 1280,
      hasAudio: true,
      libraryItemId: cat!.id,
      sizeBytes: 1,
    })
    expect(asset.id).toMatch(/^med_/)
    expect((await store.get(cat!.id)).usageCount).toBe(1)
  })

  it('explains when a library file has gone missing', async () => {
    const store = makeStore({
      probe: async (p) => {
        if (p.includes('gone')) throw new Error('ENOENT')
        return probeFor(p)
      },
    })
    await writeFile(join(clips, 'gone.mp4'), 'x')
    const [gone] = await store.add([join(clips, 'gone.mp4')])
    expect(gone).toBeUndefined() // probe fails, so it is skipped on add
    const [cat] = await store.add([join(clips, 'shocked_cat.mp4')])
    await rm(join(clips, 'shocked_cat.mp4'))
    const failing = makeStore({ probe: async () => Promise.reject(new Error('ENOENT')) })
    await expect(failing.toAsset(cat!.id)).rejects.toThrow(/moved or deleted/)
  })

  it('keeps a corrupt index aside instead of overwriting it', async () => {
    await mkdir(dataDir, { recursive: true })
    await writeFile(join(dataDir, 'library.json'), '{ not json')
    const store = makeStore()
    expect(await store.list()).toEqual([])
    await store.add([join(clips, 'shocked_cat.mp4')])
    const { readdir } = await import('node:fs/promises')
    expect((await readdir(dataDir)).some((n) => n.startsWith('library.json.broken-'))).toBe(true)
  })

  it('serialises concurrent writes', async () => {
    const store = makeStore()
    const [cat] = await store.add([join(clips, 'shocked_cat.mp4')])
    await Promise.all([
      store.update(cat!.id, { tags: ['one'] }),
      store.add([join(clips, 'vine-boom.mp3')]),
      store.update(cat!.id, { description: 'two' }),
    ])
    const reloaded = await makeStore().list()
    expect(reloaded).toHaveLength(2)
    expect(reloaded.find((i) => i.id === cat!.id)).toMatchObject({ tags: ['one'], description: 'two' })
  })

  it('works without a thumbnail maker', async () => {
    const [cat] = await makeStore({ makeThumbnail: undefined }).add([join(clips, 'shocked_cat.mp4')])
    expect(cat!.thumbnailPath).toBeUndefined()
  })
})

describe('music', () => {
  it('treats long audio as music and tags its tempo and energy', async () => {
    await writeFile(join(clips, 'song.mp3'), 'x')
    const analyzeAudio = vi.fn(async () => ({ bpm: 124, rmsDb: -12 }))
    const store = makeStore({ analyzeAudio })
    const [song] = await store.add([join(clips, 'song.mp3')], { tags: ['Hype'] })
    expect(song).toMatchObject({ role: 'music', tags: ['hype', '124 bpm', 'upbeat', 'energetic'] })
    const [boom] = await store.add([join(clips, 'vine-boom.mp3')])
    expect(boom!.role).toBe('sfx')
    expect(analyzeAudio).toHaveBeenCalledTimes(1) // sound effects aren't analysed
  })
  it('still imports when analysis fails', async () => {
    await writeFile(join(clips, 'song.mp3'), 'x')
    const store = makeStore({ analyzeAudio: async () => Promise.reject(new Error('decode failed')) })
    const [song] = await store.add([join(clips, 'song.mp3')])
    expect(song).toMatchObject({ role: 'music', tags: [] })
  })
})
