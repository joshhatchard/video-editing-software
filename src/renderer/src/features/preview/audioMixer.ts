import type { MediaAsset } from '@shared/schema'
import type { AudioVoice } from './audioPlan'
import { clamp } from '../../compositor/math'

/** The bits of HTMLMediaElement the mixer touches (lets tests pass a fake). */
export interface MediaElementLike {
  src: string
  currentTime: number
  volume: number
  playbackRate: number
  paused: boolean
  preload: string
  play(): Promise<void> | void
  pause(): void
  removeAttribute(name: string): void
  load(): void
}

/** Re-seek a playing voice when it drifts further than this from the clock (seconds). */
export const AUDIO_DRIFT = 0.15

/**
 * Plays preview audio with one media element per audible clip, kept in step with the playback clock.
 * Elements are created when a clip becomes audible and released when it stops being audible.
 */
export class AudioMixer {
  private voices = new Map<string, MediaElementLike>()
  private assets = new Map<string, MediaAsset>()

  constructor(
    private urlFor: (asset: MediaAsset) => string | undefined,
    private createElement: () => MediaElementLike = () => new Audio() as unknown as MediaElementLike,
  ) {}

  setAssets(media: MediaAsset[]): void {
    this.assets = new Map(media.map((m) => [m.id, m]))
  }

  /** Bring elements in line with the plan. When not playing, everything pauses. */
  sync(plan: AudioVoice[], playing: boolean): void {
    const wanted = new Set(playing ? plan.map((v) => v.clipId) : [])
    for (const [id, el] of this.voices) {
      if (!wanted.has(id)) {
        el.pause()
        el.removeAttribute('src')
        el.load()
        this.voices.delete(id)
      }
    }
    if (!playing) return
    for (const v of plan) {
      let el = this.voices.get(v.clipId)
      if (!el) {
        const asset = this.assets.get(v.mediaId)
        const url = asset && this.urlFor(asset)
        if (!url) continue
        el = this.createElement()
        el.preload = 'auto'
        el.src = url
        el.currentTime = v.sourceTime
        this.voices.set(v.clipId, el)
      }
      el.volume = clamp(v.gain)
      if (el.playbackRate !== v.rate) el.playbackRate = v.rate
      if (Math.abs(el.currentTime - v.sourceTime) > AUDIO_DRIFT) el.currentTime = v.sourceTime
      if (el.paused) void Promise.resolve(el.play()).catch(() => undefined)
    }
  }

  stopAll(): void {
    this.sync([], false)
  }

  get activeCount(): number {
    return this.voices.size
  }
}
