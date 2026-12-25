import type { MediaAsset, Project } from '@shared/schema'
import { projectDuration } from '@shared/engine'
import { drawFrame } from '../../compositor/drawFrame'
import { frameRequests } from '../../compositor/scene'
import { PlaybackClock, type ClockDeps } from './clock'
import { VideoFrameSource } from './videoFrameSource'
import { AudioMixer } from './audioMixer'
import { audibleVoices } from './audioPlan'

/** Largest side the live preview renders at. The compositor scales everything by frame size, so it looks identical, just smaller. */
export const PREVIEW_MAX_SIDE = 1280

export function previewSize(project: Project): { width: number; height: number } {
  const { width, height } = project.settings
  const k = Math.min(1, PREVIEW_MAX_SIDE / Math.max(width, height))
  return { width: Math.round(width * k), height: Math.round(height * k) }
}

export interface PreviewControllerOptions {
  /** Where to draw. Omit and call `setCanvas` instead (the React panel does). */
  getContext?: () => CanvasRenderingContext2D | null
  urlFor: (asset: MediaAsset) => string | undefined
  /** Playhead moved during playback (push it to the store). */
  onTime: (time: number) => void
  /** Playback reached the end. */
  onEnd: (time: number) => void
  frames?: VideoFrameSource
  mixer?: AudioMixer
  clockDeps?: Partial<ClockDeps>
}

/**
 * Drives the preview canvas: draws the frame at the playhead with the shared compositor, keeps video elements
 * and preview audio in step, and runs the play clock. No React in here, so it can be unit-tested.
 */
export class PreviewController {
  readonly frames: VideoFrameSource
  readonly mixer: AudioMixer
  private clock: PlaybackClock
  private project: Project | null = null
  private t = 0
  private ctxGetter: () => CanvasRenderingContext2D | null
  private canvas: HTMLCanvasElement | null = null

  constructor(opts: PreviewControllerOptions) {
    this.ctxGetter = opts.getContext ?? (() => this.canvas?.getContext('2d') ?? null)
    this.frames = opts.frames ?? new VideoFrameSource(opts.urlFor, () => this.redrawIfPaused())
    this.mixer = opts.mixer ?? new AudioMixer(opts.urlFor)
    this.clock = new PlaybackClock(
      (t) => {
        this.t = t
        this.render()
        opts.onTime(t)
      },
      (end) => {
        this.t = end
        this.mixer.stopAll()
        this.render()
        opts.onEnd(end)
      },
      opts.clockDeps,
    )
  }

  /** Callback ref for the preview <canvas>. */
  setCanvas = (el: HTMLCanvasElement | null): void => {
    this.canvas = el
    if (el) this.redrawIfPaused()
  }

  get playing(): boolean {
    return this.clock.running
  }

  get time(): number {
    return this.t
  }

  get duration(): number {
    return this.project ? projectDuration(this.project) : 0
  }

  setProject(project: Project): void {
    const mediaChanged = this.project?.media !== project.media
    this.project = project
    if (mediaChanged) {
      this.frames.setAssets(project.media)
      this.mixer.setAssets(project.media)
    }
    if (this.playing) this.clock.start(this.clock.time(), this.duration)
    else this.render()
  }

  /** Move the playhead (scrub). Keeps playing if it was. */
  seek(time: number): void {
    this.t = Math.max(0, time)
    if (this.playing) this.clock.start(this.t, this.duration)
    else this.render()
  }

  /** Start playback from the playhead; from the top if the playhead is at the end. Returns false if there's nothing to play. */
  play(): boolean {
    const end = this.duration
    if (end <= 0) return false
    const fps = this.project?.settings.fps ?? 30
    if (this.t >= end - 1 / fps) this.t = 0
    this.clock.start(this.t, end)
    return true
  }

  pause(): void {
    if (this.playing) this.t = this.clock.time()
    this.clock.stop()
    this.mixer.stopAll()
    this.render()
  }

  /** Draw the current frame. */
  render(): void {
    const p = this.project
    const ctx = this.ctxGetter()
    if (!p || !ctx) return
    const playing = this.playing
    this.frames.sync(frameRequests(p, this.t), playing)
    if (playing) this.mixer.sync(audibleVoices(p, this.t), true)
    const { width, height } = ctx.canvas
    drawFrame({ ctx, width, height, project: p, time: this.t, frames: this.frames })
  }

  /** A seek finished or an asset loaded: repaint so the paused frame shows the right picture. */
  redrawIfPaused(): void {
    if (!this.playing) this.render()
  }

  dispose(): void {
    this.clock.stop()
    this.mixer.stopAll()
    this.frames.dispose()
  }
}
