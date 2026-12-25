import { existsSync } from 'node:fs'
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, extname, join, resolve } from 'node:path'
import { z } from 'zod'
import { newId } from '@shared/engine'
import { LibraryItem, type LibraryQuery, type MediaAsset, type MediaRole } from '@shared/schema'
import { featureTags, type AudioFeatures } from './audioFeatures'
import type { LibraryProbe, ProbeFn, ThumbnailFn } from './probe'
import { normalizeTags, searchLibrary } from './search'

/** File types the library indexes. Anything else in a folder is skipped. */
export const LIBRARY_EXTENSIONS = {
  video: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'gif'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus'],
  image: ['png', 'jpg', 'jpeg', 'webp'],
} as const
const ALL_EXTENSIONS = new Set<string>(Object.values(LIBRARY_EXTENSIONS).flat())

export const isLibraryFile = (path: string): boolean =>
  ALL_EXTENSIONS.has(extname(path).slice(1).toLowerCase())

/** How deep `add()` looks inside a folder the user picked, and how many files it takes from one call. */
const MAX_FOLDER_DEPTH = 3
const MAX_FILES_PER_ADD = 2000

const LibraryFile = z.object({ version: z.literal(1), items: z.array(LibraryItem) })

export interface LibraryStoreOptions {
  /** Folder that holds library.json and thumbs/. Normally dataDir('library'). */
  dir: string
  probe: ProbeFn
  makeThumbnail?: ThumbnailFn
  /** Measures tempo and loudness of music files so they get "120 bpm", "upbeat", "calm" tags. Optional. */
  analyzeAudio?: (path: string) => Promise<AudioFeatures>
  now?: () => string
}

export type LibraryMeta = { tags?: string[]; description?: string; role?: MediaRole }
export type LibraryPatch = Partial<Pick<LibraryItem, 'name' | 'tags' | 'description' | 'role'>>

/** "funny_cat-stare.mp4" -> "funny cat stare" */
export const displayName = (path: string): string =>
  basename(path, extname(path))
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || basename(path)

/** Short audio is a sound effect, longer audio is music, anything with a picture is a meme clip. */
const defaultRole = (probe: LibraryProbe): MediaRole =>
  probe.kind === 'audio' ? (probe.duration >= 20 ? 'music' : 'sfx') : 'meme'

/**
 * The user's own clip library. Files stay where they are (never copied, never downloaded); the index is
 * library.json in the app's data folder. All writes go through one queue so two quick edits can't lose each other.
 */
export class LibraryStore {
  private items: LibraryItem[] | null = null
  private queue: Promise<unknown> = Promise.resolve()
  private readonly now: () => string

  constructor(private readonly opts: LibraryStoreOptions) {
    this.now = opts.now ?? (() => new Date().toISOString())
  }

  private get file(): string {
    return join(this.opts.dir, 'library.json')
  }
  private get thumbsDir(): string {
    return join(this.opts.dir, 'thumbs')
  }

  private async load(): Promise<LibraryItem[]> {
    if (this.items) return this.items
    try {
      const raw = JSON.parse(await readFile(this.file, 'utf8')) as unknown
      this.items = LibraryFile.parse(raw).items
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT' && existsSync(this.file)) {
        // Keep a corrupt index aside instead of silently overwriting the user's tags.
        await rename(this.file, `${this.file}.broken-${Date.now()}`).catch(() => undefined)
      }
      this.items = []
    }
    return this.items
  }

  private async persist(items: LibraryItem[]): Promise<void> {
    await mkdir(this.opts.dir, { recursive: true })
    const tmp = `${this.file}.tmp`
    await writeFile(tmp, JSON.stringify({ version: 1, items }, null, 2))
    await rename(tmp, this.file)
    this.items = items
  }

  /** Runs `fn` after every earlier write has finished. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn)
    this.queue = next.catch(() => undefined)
    return next
  }

  async list(query?: LibraryQuery): Promise<LibraryItem[]> {
    await this.queue
    return searchLibrary(await this.load(), query)
  }

  async get(id: string): Promise<LibraryItem> {
    await this.queue
    const item = (await this.load()).find((i) => i.id === id)
    if (!item) throw new Error('That clip is no longer in your library.')
    return item
  }

  /**
   * Index files. A folder adds the media files inside it (a few levels deep). A file that is already in the
   * library is returned as is (its tags are merged with any new ones). Files that can't be read are skipped.
   */
  add(paths: string[], meta: LibraryMeta = {}): Promise<LibraryItem[]> {
    return this.serial(async () => {
      const files = await expandPaths(paths)
      const items = [...(await this.load())]
      const out: LibraryItem[] = []
      const tags = normalizeTags(meta.tags)
      for (const path of files) {
        const existing = items.findIndex((i) => i.path === path)
        if (existing >= 0) {
          const merged = { ...items[existing]!, tags: normalizeTags([...items[existing]!.tags, ...tags]) }
          items[existing] = merged
          out.push(merged)
          continue
        }
        let probe: LibraryProbe
        try {
          probe = await this.opts.probe(path)
        } catch {
          continue // not a readable media file
        }
        const id = newId('lib')
        const role = meta.role ?? defaultRole(probe)
        const auto = probe.kind === 'audio' && role === 'music' ? await this.audioTags(path) : []
        const item: LibraryItem = {
          id,
          path,
          name: displayName(path),
          kind: probe.kind,
          role,
          duration: probe.duration,
          tags: normalizeTags([...tags, ...auto]),
          description: meta.description?.trim() ?? '',
          thumbnailPath: await this.thumbnail(id, path, probe),
          addedAt: this.now(),
          usageCount: 0,
        }
        items.push(LibraryItem.parse(item))
        out.push(item)
      }
      if (out.length) await this.persist(items)
      return out
    })
  }

  update(id: string, patch: LibraryPatch): Promise<LibraryItem> {
    return this.serial(async () => {
      const items = [...(await this.load())]
      const i = items.findIndex((it) => it.id === id)
      if (i < 0) throw new Error('That clip is no longer in your library.')
      const next: LibraryItem = { ...items[i]! }
      if (patch.name !== undefined) next.name = patch.name.trim() || next.name
      if (patch.tags !== undefined) next.tags = normalizeTags(patch.tags)
      if (patch.description !== undefined) next.description = patch.description.trim()
      if (patch.role !== undefined) next.role = patch.role
      items[i] = LibraryItem.parse(next)
      await this.persist(items)
      return items[i]!
    })
  }

  /** Forgets the clip and its cached thumbnail. The user's file itself is never touched. */
  remove(id: string): Promise<void> {
    return this.serial(async () => {
      const items = await this.load()
      const item = items.find((i) => i.id === id)
      if (!item) return
      if (item.thumbnailPath?.startsWith(resolve(this.thumbsDir)))
        await rm(item.thumbnailPath, { force: true }).catch(() => undefined)
      await this.persist(items.filter((i) => i.id !== id))
    })
  }

  /** A MediaAsset for a project, pointing at the library file. Counts as one use (the ranking prefers used clips). */
  toAsset(id: string): Promise<MediaAsset> {
    return this.serial(async () => {
      const items = [...(await this.load())]
      const i = items.findIndex((it) => it.id === id)
      if (i < 0) throw new Error('That clip is no longer in your library.')
      const item = items[i]!
      let probe: LibraryProbe
      try {
        probe = await this.opts.probe(item.path)
      } catch {
        throw new Error(`Can't open "${item.name}". It may have been moved or deleted (${item.path}).`)
      }
      items[i] = { ...item, usageCount: item.usageCount + 1, duration: probe.duration }
      await this.persist(items)
      const size = await stat(item.path).then(
        (s) => s.size,
        () => probe.sizeBytes,
      )
      return {
        id: newId('med'),
        kind: probe.kind,
        role: item.role,
        path: item.path,
        name: item.name,
        duration: probe.duration,
        width: probe.width,
        height: probe.height,
        fps: probe.fps,
        hasAudio: probe.hasAudio,
        sizeBytes: size,
        thumbnailPath: item.thumbnailPath,
        libraryItemId: item.id,
        addedAt: this.now(),
      }
    })
  }

  private async audioTags(path: string): Promise<string[]> {
    if (!this.opts.analyzeAudio) return []
    try {
      return featureTags(await this.opts.analyzeAudio(path))
    } catch {
      return [] // tags are a bonus; never fail an import over them
    }
  }

  private async thumbnail(id: string, path: string, probe: LibraryProbe): Promise<string | undefined> {
    if (!this.opts.makeThumbnail || probe.kind === 'audio') return undefined
    const out = resolve(this.thumbsDir, `${id}.jpg`)
    try {
      await mkdir(this.thumbsDir, { recursive: true })
      await this.opts.makeThumbnail(path, out, probe)
      return existsSync(out) ? out : undefined
    } catch {
      return undefined
    }
  }
}

/** Files and folders -> absolute media file paths, de-duplicated, in a stable order. */
export async function expandPaths(paths: string[]): Promise<string[]> {
  const out = new Set<string>()
  const walk = async (p: string, depth: number): Promise<void> => {
    if (out.size >= MAX_FILES_PER_ADD) return
    const s = await stat(p).catch(() => null)
    if (!s) return
    if (s.isFile()) {
      if (isLibraryFile(p)) out.add(p)
      return
    }
    if (!s.isDirectory() || depth > MAX_FOLDER_DEPTH) return
    const entries = (await readdir(p)).filter((n) => !n.startsWith('.')).sort()
    for (const name of entries) await walk(join(p, name), depth + 1)
  }
  for (const p of paths) await walk(resolve(p), 0)
  return [...out]
}
