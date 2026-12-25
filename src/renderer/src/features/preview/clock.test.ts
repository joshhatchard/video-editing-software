import { describe, expect, it } from 'vitest'
import { PlaybackClock } from './clock'

function harness() {
  let now = 1000
  let queued: (() => void) | null = null
  const ticks: number[] = []
  const ends: number[] = []
  const clock = new PlaybackClock(
    (t) => ticks.push(t),
    (t) => ends.push(t),
    {
      now: () => now,
      requestFrame: (cb) => {
        queued = cb
        return 1
      },
      cancelFrame: () => {
        queued = null
      },
    },
  )
  const frame = (ms: number) => {
    now += ms
    const cb = queued
    queued = null
    cb?.()
  }
  return { clock, ticks, ends, frame }
}

describe('PlaybackClock', () => {
  it('follows wall time from the start point, even when frames are dropped', () => {
    const h = harness()
    h.clock.start(2, 10)
    h.frame(16)
    h.frame(100) // a slow frame
    expect(h.ticks[0]).toBeCloseTo(2.016)
    expect(h.ticks[1]).toBeCloseTo(2.116)
    expect(h.clock.running).toBe(true)
  })

  it('stops at the end and reports it', () => {
    const h = harness()
    h.clock.start(9.9, 10)
    h.frame(200)
    expect(h.ends).toEqual([10])
    expect(h.clock.running).toBe(false)
  })

  it('stop cancels the next frame; restart resets the origin', () => {
    const h = harness()
    h.clock.start(0, 10)
    h.clock.stop()
    h.frame(16)
    expect(h.ticks).toEqual([])
    h.clock.start(5, 10)
    h.frame(500)
    expect(h.ticks).toEqual([5.5])
  })
})
