import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { MediaAsset, ProbeResult, type MediaKind, type MediaRole } from '@shared/schema'
import { newId } from '@shared/engine/ids'
import { createLimiter, runTool } from './ffmpeg'
import { extractPeaks } from './peaks'
import { probeFile, type ProbeDetails } from './probe'
import { proxyArgs, proxyReason, thumbnailArgs, thumbnailTime } from './transcode'

/** Bump when the cached files' format changes, so old caches are ignored. */
const CACHE_VERSION = 1

export interface MediaImporterDeps {
  ffmpeg: string
  ffprobe: string
  /** Folder for proxies, thumbnails and peaks, one sub-folder per source file version. */
  cacheRoot: string
  /** Simultaneous proxy encodes (CPU heavy). */
  proxyConcurrency?: number
  newId?: () => string
  now?: () => Date
  log?: (msg: string) => void
}

interface CacheMeta {
  version: number
  probe: ProbeResult
  proxyReason: string | null
}

export interface MediaImporter {
  importFiles(paths: string[], role?: MediaRole): Promise<MediaAsset[]>
  /** Peaks for an asset (0..1, PEAKS_PER_SECOND per second); computed and cached if missing. */
  waveform(asset: MediaAsset): Promise<number[]>
  /** Cache folder for a file (stable while the file is unchanged). Other WS4 modules cache next to it. */
  cacheDirFor(filePath: string): Promise<string>
}

export const defaultRole = (kind: MediaKind): MediaRole => (kind === 'audio' ? 'music' : 'footage')

/** Same file, same size, same modified time → same key. Editing the file invalidates its cache. */
export function cacheKey(absPath: string, size: number, mtimeMs: number): string {
  return createHash('sha1')
    .update(`${CACHE_VERSION}|${absPath}|${size}|${Math.round(mtimeMs)}`)
    .digest('hex')
    .slice(0, 20)
}

async function writeAtomic(path: string, data: string | Buffer): Promise<void> {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`
  await writeFile(tmp, data)
  await rename(tmp, path)
}

export function createMediaImporter(deps: MediaImporterDeps): MediaImporter {
  const log = deps.log ?? ((m: string) => console.warn(`[media] ${m}`))
  const makeId = deps.newId ?? (() => newId('med'))
  const now = deps.now ?? (() => new Date())
  const heavy = createLimiter(deps.proxyConcurrency ?? 2)
  const light = createLimiter(4)
  const inflight = new Map<string, Promise<Omit<MediaAsset, 'id' | 'role' | 'addedAt'>>>()

  async function locate(filePath: string): Promise<{ abs: string; dir: string; size: number }> {
    const abs = resolve(filePath)
    const st = await stat(abs)
    if (!st.isFile()) throw new Error(`${basename(abs)} is not a file`)
    const dir = join(deps.cacheRoot, cacheKey(abs, st.size, st.mtimeMs))
    await mkdir(dir, { recursive: true })
    return { abs, dir, size: st.size }
  }

  async function loadMeta(dir: string): Promise<CacheMeta | null> {
    try {
      const meta = JSON.parse(await readFile(join(dir, 'meta.json'), 'utf8')) as CacheMeta
      if (meta.version !== CACHE_VERSION) return null
      return { ...meta, probe: ProbeResult.parse(meta.probe) }
    } catch {
      return null
    }
  }

  let tmpCounter = 0

  /** Run `make(tmpPath)` unless `final` exists; returns final path, or undefined if it failed (logged). */
  async function cached(
    final: string,
    what: string,
    make: (tmp: string) => Promise<void>,
  ): Promise<string | undefined> {
    if (existsSync(final)) return final
    const tmp = final.replace(/(\.\w+)$/, `.${process.pid}-${++tmpCounter}.part$1`)
    try {
      await make(tmp)
      await rename(tmp, final)
      return final
    } catch (err) {
      await rm(tmp, { force: true })
      log(`${what} failed: ${(err as Error).message}`)
      return undefined
    }
  }

  async function peaksFile(abs: string, dir: string): Promise<string | undefined> {
    return cached(join(dir, 'peaks.json'), `Waveform for ${basename(abs)}`, async (tmp) => {
      const peaks = await light(() => extractPeaks(deps.ffmpeg, abs))
      await writeFile(tmp, JSON.stringify(peaks))
    })
  }

  async function prepare(filePath: string): Promise<Omit<MediaAsset, 'id' | 'role' | 'addedAt'>> {
    const { abs, dir, size } = await locate(filePath)
    let meta = await loadMeta(dir)
    if (!meta) {
      let details: ProbeDetails
      try {
        details = await light(() => probeFile(deps.ffprobe, abs, size))
      } catch (err) {
        throw new Error(
          `${basename(abs)} isn't a video, audio or image file we can read (${(err as Error).message})`,
          { cause: err },
        )
      }
      meta = { version: CACHE_VERSION, probe: details.result, proxyReason: proxyReason(details, abs) }
      await writeAtomic(join(dir, 'meta.json'), JSON.stringify(meta))
    }
    const p = meta.probe

    const thumb =
      p.kind === 'audio'
        ? Promise.resolve(undefined)
        : cached(join(dir, 'thumb.jpg'), `Thumbnail for ${basename(abs)}`, async (tmp) => {
            await light(async () => {
              try {
                await runTool(deps.ffmpeg, thumbnailArgs(abs, tmp, thumbnailTime(p.duration)))
              } catch {
                await runTool(deps.ffmpeg, thumbnailArgs(abs, tmp, 0)) // seek past the end on odd files
              }
            })
          })
    const peaks = p.hasAudio ? peaksFile(abs, dir) : Promise.resolve(undefined)
    const proxy = meta.proxyReason
      ? cached(join(dir, 'proxy.mp4'), `Proxy for ${basename(abs)} (${meta.proxyReason})`, (tmp) =>
          heavy(() => runTool(deps.ffmpeg, proxyArgs(abs, tmp, p.hasAudio)).then(() => undefined)),
        )
      : Promise.resolve(undefined)

    const [thumbnailPath, waveformPath, proxyPath] = await Promise.all([thumb, peaks, proxy])
    return {
      kind: p.kind,
      path: abs,
      name: basename(abs),
      duration: p.duration,
      width: p.width,
      height: p.height,
      fps: p.fps,
      hasAudio: p.hasAudio,
      sizeBytes: p.sizeBytes ?? size,
      proxyPath,
      thumbnailPath,
      waveformPath,
    }
  }

  return {
    async importFiles(paths, role) {
      const results = await Promise.allSettled(
        paths.map(async (path) => {
          const key = resolve(path)
          let job = inflight.get(key)
          if (!job) {
            job = prepare(path).finally(() => inflight.delete(key))
            inflight.set(key, job)
          }
          const base = await job
          return MediaAsset.parse({
            ...base,
            id: makeId(),
            role: role ?? defaultRole(base.kind),
            addedAt: now().toISOString(),
          })
        }),
      )
      const assets: MediaAsset[] = []
      const failures: string[] = []
      for (const r of results) {
        if (r.status === 'fulfilled') assets.push(r.value)
        else failures.push((r.reason as Error).message)
      }
      for (const f of failures) log(f)
      // Partial success returns what worked. Only throw when nothing could be imported, so the user sees why.
      if (assets.length === 0 && failures.length > 0) throw new Error(failures.join('\n'))
      return assets
    },

    async waveform(asset) {
      if (asset.waveformPath && existsSync(asset.waveformPath)) {
        return JSON.parse(await readFile(asset.waveformPath, 'utf8')) as number[]
      }
      if (!asset.hasAudio) return []
      const { abs, dir } = await locate(asset.path)
      const file = await peaksFile(abs, dir)
      if (!file) throw new Error(`Couldn't read the audio in ${basename(abs)}`)
      return JSON.parse(await readFile(file, 'utf8')) as number[]
    },

    async cacheDirFor(filePath) {
      return (await locate(filePath)).dir
    },
  }
}
