import type { VideoLike, ImageLike } from './videoFrameSource'
import type { MediaElementLike } from './audioMixer'

/** Minimal fake <video>/<audio>: records seeks and play/pause, fires listeners on demand. */
export class FakeMedia implements VideoLike, MediaElementLike {
  src = ''
  private t = 0
  playbackRate = 1
  paused = true
  muted = false
  preload = ''
  readyState = 4
  seeking = false
  volume = 1
  seeks: number[] = []
  plays = 0
  listeners = new Map<string, (() => void)[]>()
  get currentTime() {
    return this.t
  }
  set currentTime(v: number) {
    this.t = v
    this.seeks.push(v)
  }
  /** Move playback position without counting it as a seek (as real playback would). */
  advance(to: number) {
    this.t = to
  }
  play() {
    this.paused = false
    this.plays++
  }
  pause() {
    this.paused = true
  }
  addEventListener(type: string, cb: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), cb])
  }
  emit(type: string) {
    for (const cb of this.listeners.get(type) ?? []) cb()
  }
  removeAttribute(name: string) {
    if (name === 'src') this.src = ''
  }
  load() {}
}

export class FakeImg implements ImageLike {
  src = ''
  complete = true
  naturalWidth = 800
  naturalHeight = 600
  addEventListener() {}
}
