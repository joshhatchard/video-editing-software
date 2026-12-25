/**
 * Playback clock for the preview. Time comes from a monotonic clock (performance.now), not from counting
 * animation frames, so playback stays in real time even when frames are dropped. `onTick` runs once per
 * animation frame with the timeline time; the clock stops itself at `end`.
 */
export interface ClockDeps {
  now: () => number
  requestFrame: (cb: () => void) => number
  cancelFrame: (id: number) => void
}

const browserDeps = (): ClockDeps => ({
  now: () => performance.now(),
  requestFrame: (cb) => requestAnimationFrame(cb),
  cancelFrame: (id) => cancelAnimationFrame(id),
})

export class PlaybackClock {
  private origin = 0
  private startAt = 0
  private raf: number | null = null
  private deps: ClockDeps

  constructor(
    private onTick: (time: number) => void,
    private onEnd: (time: number) => void,
    deps?: Partial<ClockDeps>,
  ) {
    this.deps = { ...browserDeps(), ...deps }
  }

  get running(): boolean {
    return this.raf !== null
  }

  /** Current timeline time while running. */
  time(): number {
    return this.startAt + (this.deps.now() - this.origin) / 1000
  }

  /** Start (or restart) from timeline time `from`, stopping at `end`. */
  start(from: number, end: number): void {
    this.stop()
    this.origin = this.deps.now()
    this.startAt = from
    const loop = () => {
      const t = this.time()
      if (t >= end) {
        this.raf = null
        this.onEnd(end)
        return
      }
      this.onTick(t)
      this.raf = this.deps.requestFrame(loop)
    }
    this.raf = this.deps.requestFrame(loop)
  }

  stop(): void {
    if (this.raf !== null) this.deps.cancelFrame(this.raf)
    this.raf = null
  }
}
