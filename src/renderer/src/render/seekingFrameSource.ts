import type { FrameSource } from '../compositor/types'

/** One entry of the compositor's `frameRequests(project, time)`. */
export interface FrameRequest {
  mediaId: string
  sourceTime: number
}

/** One decoder for one media file at one playback position. */
export interface MediaHandle {
  readonly image: CanvasImageSource
  /** Source time of the frame `image` currently shows (NaN before the first seek). */
  readonly time: number
  /** Show the frame at `sourceTime`; resolves once it can be drawn. */
  seek(sourceTime: number): Promise<void>
  dispose(): void
}

export interface MediaLoader {
  open(mediaId: string): Promise<MediaHandle>
}

/** Two seeks closer than this land on the same frame (well under a frame at 120 fps). */
const SAME = 1e-4

/**
 * Frame-accurate FrameSource for export. Before each frame, `prepare` seeks one handle per request and waits
 * for every seek, so drawFrame() always paints the exact frame. When a frame needs the same file twice (a
 * transition between two cuts of one take), each use gets its own handle.
 */
export class SeekingFrameSource implements FrameSource {
  private readonly pools = new Map<string, MediaHandle[]>()
  private readonly opening = new Map<string, Promise<MediaHandle>>()

  constructor(private readonly loader: MediaLoader) {}

  async prepare(requests: FrameRequest[]): Promise<void> {
    const byMedia = new Map<string, number[]>()
    for (const r of requests) byMedia.set(r.mediaId, [...(byMedia.get(r.mediaId) ?? []), r.sourceTime])

    await Promise.all(
      [...byMedia].map(async ([mediaId, times]) => {
        const pool = this.pools.get(mediaId) ?? []
        this.pools.set(mediaId, pool)
        while (pool.length < times.length) pool.push(await this.openOnce(mediaId, pool.length))
        // Pair each wanted time with the handle already nearest to it, so sequential frames only step forward.
        const free = [...pool]
        const jobs: Promise<void>[] = []
        for (const t of [...times].sort((a, b) => a - b)) {
          let best = 0
          for (let i = 1; i < free.length; i++)
            if (dist(free[i]!.time, t) < dist(free[best]!.time, t)) best = i
          const h = free.splice(best, 1)[0]!
          if (!(Math.abs(h.time - t) < SAME)) jobs.push(h.seek(t))
        }
        await Promise.all(jobs)
      }),
    )
  }

  frame(mediaId: string, sourceTime: number): CanvasImageSource | null {
    const pool = this.pools.get(mediaId)
    if (!pool?.length) return null
    let best = pool[0]!
    for (const h of pool) if (dist(h.time, sourceTime) < dist(best.time, sourceTime)) best = h
    return Number.isNaN(best.time) ? null : best.image
  }

  dispose(): void {
    for (const pool of this.pools.values()) for (const h of pool) h.dispose()
    this.pools.clear()
    this.opening.clear()
  }

  private openOnce(mediaId: string, slot: number): Promise<MediaHandle> {
    const key = `${mediaId}#${slot}`
    let p = this.opening.get(key)
    if (!p) {
      p = this.loader.open(mediaId)
      this.opening.set(key, p)
    }
    return p
  }
}

const dist = (a: number, b: number): number => (Number.isNaN(a) ? Infinity : Math.abs(a - b))
