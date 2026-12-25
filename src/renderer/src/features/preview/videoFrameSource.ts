import type { MediaAsset } from '@shared/schema'
import type { FrameSource } from '../../compositor/types'
import type { FrameRequest } from '../../compositor/scene'

/** The bits of HTMLVideoElement / HTMLImageElement the source uses, so tests can pass fakes. */
export interface VideoLike {
  src: string
  currentTime: number
  playbackRate: number
  paused: boolean
  muted: boolean
  preload: string
  readyState: number
  seeking: boolean
  play(): Promise<void> | void
  pause(): void
  addEventListener(type: string, cb: () => void): void
  removeAttribute(name: string): void
  load(): void
}
export interface ImageLike {
  src: string
  complete: boolean
  naturalWidth: number
  addEventListener(type: string, cb: () => void): void
}

export interface VideoFrameSourceDeps {
  createVideo: () => VideoLike
  createImage: () => ImageLike
}

/** While playing, let a video run freely unless it drifts this far from the clock (seconds). */
export const PLAY_DRIFT = 0.2
/** At most this many decoders per file (a transition between two cuts of one file needs two). */
const MAX_SLOTS = 3
const HAVE_CURRENT_DATA = 2

interface Slot {
  el: VideoLike
  /** Source time we last asked this slot for. */
  target: number
  used: boolean
}

/**
 * Preview FrameSource backed by muted <video> elements (audio is the AudioMixer's job). Each file gets a small
 * pool of elements so two parts of one clip can show at once during a transition. While paused, elements seek to
 * the exact frame; while playing they run at the clip's speed and are only re-seeked when they drift.
 * Prefers the 720p proxy when the media pipeline made one.
 */
export class VideoFrameSource implements FrameSource {
  private slots = new Map<string, Slot[]>()
  private images = new Map<string, ImageLike>()
  private assets = new Map<string, MediaAsset>()
  private deps: VideoFrameSourceDeps

  /**
   * @param urlFor  URL for an asset's playable file (sync; resolve async URLs before calling setAssets).
   * @param onFrameReady  called when a seek or load finishes, so a paused preview can redraw.
   */
  constructor(
    private urlFor: (asset: MediaAsset) => string | undefined,
    private onFrameReady: () => void = () => undefined,
    deps?: Partial<VideoFrameSourceDeps>,
  ) {
    this.deps = {
      createVideo: () => document.createElement('video') as unknown as VideoLike,
      createImage: () => new Image() as unknown as ImageLike,
      ...deps,
    }
  }

  setAssets(media: MediaAsset[]): void {
    this.assets = new Map(media.map((m) => [m.id, m]))
    for (const id of [...this.slots.keys()]) if (!this.assets.has(id)) this.release(id)
    for (const id of [...this.images.keys()]) if (!this.assets.has(id)) this.images.delete(id)
  }

  /** Point the elements at the requested source times. Call once per drawn frame (cheap when nothing moved). */
  sync(requests: FrameRequest[], playing: boolean): void {
    for (const pool of this.slots.values()) for (const s of pool) s.used = false
    for (const r of requests) {
      const asset = this.assets.get(r.mediaId)
      if (!asset) continue
      if (asset.kind === 'image') {
        this.image(asset)
        continue
      }
      if (asset.kind !== 'video') continue
      const slot = this.pick(asset, r.sourceTime)
      if (!slot) continue
      slot.used = true
      slot.target = r.sourceTime
      const el = slot.el
      const drift = Math.abs(el.currentTime - r.sourceTime)
      if (playing) {
        if (el.playbackRate !== r.rate) el.playbackRate = r.rate
        if (drift > PLAY_DRIFT) el.currentTime = r.sourceTime
        if (el.paused) void Promise.resolve(el.play()).catch(() => undefined)
      } else {
        if (!el.paused) el.pause()
        if (drift > 0.5 / 60) el.currentTime = r.sourceTime
      }
    }
    for (const pool of this.slots.values()) for (const s of pool) if (!s.used && !s.el.paused) s.el.pause()
  }

  frame(mediaId: string, sourceTime: number): CanvasImageSource | null {
    const asset = this.assets.get(mediaId)
    if (!asset) return null
    if (asset.kind === 'image') {
      const img = this.image(asset)
      return img && img.complete && img.naturalWidth > 0 ? (img as unknown as CanvasImageSource) : null
    }
    const pool = this.slots.get(mediaId)
    if (!pool?.length) return null
    let best: Slot | null = null
    for (const s of pool) {
      if (s.el.readyState < HAVE_CURRENT_DATA) continue
      if (!best || Math.abs(s.target - sourceTime) < Math.abs(best.target - sourceTime)) best = s
    }
    return best ? (best.el as unknown as CanvasImageSource) : null
  }

  /** Seek everything to exactly these frames and wait (up to 2 s) for them. */
  async prepare(requests: FrameRequest[] | { mediaId: string; sourceTime: number }[]): Promise<void> {
    this.sync(
      requests.map((r) => ({ rate: 1, ...r })),
      false,
    )
    const waits: Promise<void>[] = []
    for (const pool of this.slots.values())
      for (const s of pool)
        if (s.used && (s.el.seeking || s.el.readyState < HAVE_CURRENT_DATA))
          waits.push(
            new Promise((resolve) => {
              s.el.addEventListener('seeked', () => resolve())
              s.el.addEventListener('loadeddata', () => resolve())
              setTimeout(resolve, 2000)
            }),
          )
    await Promise.all(waits)
  }

  /** Free every element (on unmount). */
  dispose(): void {
    for (const id of [...this.slots.keys()]) this.release(id)
    this.images.clear()
  }

  private pick(asset: MediaAsset, t: number): Slot | null {
    let pool = this.slots.get(asset.id)
    if (!pool) this.slots.set(asset.id, (pool = []))
    let best: Slot | null = null
    for (const s of pool) {
      if (s.used) continue
      if (!best || Math.abs(s.target - t) < Math.abs(best.target - t)) best = s
    }
    if (best && (Math.abs(best.target - t) < 1 || pool.length >= MAX_SLOTS)) return best
    const url = this.urlFor(asset)
    if (!url) return best
    const el = this.deps.createVideo()
    el.muted = true
    el.preload = 'auto'
    el.addEventListener('seeked', this.onFrameReady)
    el.addEventListener('loadeddata', this.onFrameReady)
    el.src = url
    el.currentTime = t
    const slot: Slot = { el, target: t, used: false }
    pool.push(slot)
    return slot
  }

  private image(asset: MediaAsset): ImageLike | undefined {
    let img = this.images.get(asset.id)
    if (!img) {
      const url = this.urlFor(asset)
      if (!url) return undefined
      img = this.deps.createImage()
      img.addEventListener('load', this.onFrameReady)
      img.src = url
      this.images.set(asset.id, img)
    }
    return img
  }

  private release(id: string): void {
    for (const s of this.slots.get(id) ?? []) {
      s.el.pause()
      s.el.removeAttribute('src')
      s.el.load()
    }
    this.slots.delete(id)
  }
}
