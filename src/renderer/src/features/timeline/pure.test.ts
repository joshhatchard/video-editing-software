import { describe, expect, it } from 'vitest'
import { fakeMediaClip, fakeProject } from '@shared/engine/testing'
import {
  clampZoom,
  fitZoom,
  formatRulerTime,
  formatTimecode,
  tickSpacing,
  ticks,
  timeToX,
  xToTime,
  zoomAround,
} from './geometry'
import { isTypingTarget, keyToAction, nextShuttleRate } from './keymap'
import { drawPeaks, slicePeaks } from './peaks'
import { snapPoints, snapSpan, snapTime } from './snapping'

describe('geometry', () => {
  it('maps time and pixels', () => {
    expect(timeToX(2.5, 80)).toBe(200)
    expect(xToTime(200, 80)).toBe(2.5)
    expect(xToTime(-10, 80)).toBe(0)
  })

  it('clamps and fits zoom', () => {
    expect(clampZoom(1)).toBe(10)
    expect(clampZoom(10_000)).toBe(600)
    expect(fitZoom(10, 1000)).toBeCloseTo(92)
    expect(fitZoom(0, 1000)).toBe(80)
  })

  it('zooms around the pointer keeping the time under it fixed', () => {
    const before = (300 + 100) / 50 // time under pointer
    const r = zoomAround(50, 300, 100, 2)
    expect(r.zoom).toBe(100)
    expect((r.scrollLeft + 100) / r.zoom).toBeCloseTo(before)
  })

  it('picks tick spacing that leaves room for labels', () => {
    expect(tickSpacing(80).major).toBe(1)
    expect(tickSpacing(10).major).toBe(10)
    expect(tickSpacing(600).major).toBeLessThan(0.2)
    const t = ticks(0, 3, 80)
    expect(t.filter((x) => x.major).map((x) => x.label)).toEqual(['0:00', '0:01', '0:02', '0:03'])
    expect(t.length).toBeGreaterThan(4)
  })

  it('formats labels and timecodes', () => {
    expect(formatRulerTime(65, 5)).toBe('1:05')
    expect(formatRulerTime(1.5, 0.5)).toBe('0:01.5')
    expect(formatRulerTime(1 + 15 / 30, 1 / 30, 30)).toBe('0:01.15f')
    expect(formatTimecode(61.5, 30)).toBe('1:01:15')
    expect(formatTimecode(0, 30)).toBe('0:00:00')
  })
})

describe('snapping', () => {
  const p = fakeProject()
  p.tracks[1]!.clips = [fakeMediaClip({ id: 'x', start: 4, duration: 2 })]
  const pts = snapPoints(p, 7.5, ['clip_main'])
  const opts = { zoom: 80, fps: 30, enabled: true }

  it('collects origin, playhead and other clip edges', () => {
    expect(pts.map((x) => x.time)).toEqual([0, 4, 6, 7.5])
  })

  it('snaps within the pixel threshold, else frame-aligns', () => {
    expect(snapTime(4.05, pts, opts)).toMatchObject({ time: 4, snappedTo: { kind: 'clip' } })
    expect(snapTime(4.5, pts, opts).snappedTo).toBeUndefined()
    expect(snapTime(4.51, pts, opts).time).toBeCloseTo(Math.round(4.51 * 30) / 30)
    expect(snapTime(4.05, pts, { ...opts, enabled: false }).snappedTo).toBeUndefined()
  })

  it('snaps a span by whichever edge is closer', () => {
    // A 1 s clip starting at 6.45: its end (7.45) is 0.05 from the playhead, its start 0.45 from 6.
    expect(snapSpan(6.45, 1, pts, opts)).toMatchObject({ time: 6.5, edge: 'end' })
    expect(snapSpan(5.97, 1, pts, opts)).toMatchObject({ time: 6, edge: 'start' })
    expect(snapSpan(-3, 1, pts, { ...opts, enabled: false }).time).toBe(0)
  })
})

describe('peaks', () => {
  it('slices the clip range and resamples with max', () => {
    const peaks = [0, 0.2, 0.4, 0.6, 0.8, 1, 0.5, 0.1, 0, 0] // 10 peaks over 10 s
    expect(slicePeaks(peaks, 10, 2, 6, 2)).toEqual([0.6, 1])
    expect(slicePeaks(peaks, 10, 0, 10, 10)).toEqual(peaks)
    expect(slicePeaks(peaks, 10, 5, 5, 3)).toEqual([0, 0, 0])
    expect(slicePeaks([], 10, 0, 1, 2)).toEqual([0, 0])
    // More bars than peaks: neighbouring bars reuse the same peak.
    expect(slicePeaks(peaks, 10, 5, 6, 4)).toEqual([1, 1, 1, 1])
  })

  it('draws one bar per value', () => {
    const calls: number[][] = []
    const ctx = { clearRect: () => undefined, fillRect: (...a: number[]) => calls.push(a), fillStyle: '' }
    drawPeaks(ctx as never, [0, 1], 10, 10, '#fff')
    expect(calls).toHaveLength(2)
    expect(calls[1]![3]).toBe(10)
    expect(ctx.fillStyle).toBe('#fff')
  })
})

describe('keymap', () => {
  it('maps keys to actions', () => {
    expect(keyToAction({ key: 's' })).toBe('split')
    expect(keyToAction({ key: 'S' })).toBe('split')
    expect(keyToAction({ key: 'Delete' })).toBe('delete')
    expect(keyToAction({ key: 'Backspace', shiftKey: true })).toBe('rippleDelete')
    expect(keyToAction({ key: 'ArrowLeft' })).toBe('frameBack')
    expect(keyToAction({ key: 'ArrowRight', shiftKey: true })).toBe('secondForward')
    expect(keyToAction({ key: 'ArrowLeft', altKey: true })).toBe('nudgeLeft')
    expect(keyToAction({ key: 'ArrowRight', altKey: true, shiftKey: true })).toBe('nudgeRightMore')
    expect(keyToAction({ key: 'j' })).toBe('shuttleBack')
    expect(keyToAction({ key: 'k' })).toBe('shuttleStop')
    expect(keyToAction({ key: 'l' })).toBe('shuttleForward')
    expect(keyToAction({ key: 'Z', shiftKey: true })).toBe('zoomFit')
    expect(keyToAction({ key: 'a', metaKey: true })).toBe('selectAll')
  })

  it('leaves app-level shortcuts alone', () => {
    expect(keyToAction({ key: 'z', metaKey: true })).toBeNull()
    expect(keyToAction({ key: 's', ctrlKey: true })).toBeNull()
    expect(keyToAction({ key: 'z' })).toBeNull()
    expect(keyToAction({ key: 'q' })).toBeNull()
    // Space belongs to the preview's transport.
    expect(keyToAction({ key: ' ' })).toBeNull()
  })

  it('speeds the shuttle up and turns it round', () => {
    expect(nextShuttleRate(0, 'shuttleForward')).toBe(1)
    expect(nextShuttleRate(1, 'shuttleForward')).toBe(2)
    expect(nextShuttleRate(8, 'shuttleForward')).toBe(8)
    expect(nextShuttleRate(4, 'shuttleBack')).toBe(-1)
    expect(nextShuttleRate(-2, 'shuttleBack')).toBe(-4)
    expect(nextShuttleRate(-2, 'shuttleForward')).toBe(1)
    expect(nextShuttleRate(-2, 'shuttleStop')).toBe(0)
  })

  it('spots typing targets', () => {
    expect(isTypingTarget(null)).toBe(false)
    expect(isTypingTarget({ tagName: 'TEXTAREA' } as unknown as EventTarget)).toBe(true)
    expect(isTypingTarget({ tagName: 'INPUT', type: 'text' } as unknown as EventTarget)).toBe(true)
    expect(isTypingTarget({ tagName: 'INPUT', type: 'range' } as unknown as EventTarget)).toBe(false)
    expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true)
    expect(isTypingTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false)
  })
})
