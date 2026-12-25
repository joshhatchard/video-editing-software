import { afterEach, describe, expect, it } from 'vitest'
import type { Effect, MediaClip } from '@shared/schema'
import { EFFECTS, effectProgress, flashAlpha, shakeOffset, withEffects, zoomPunchAmount } from './effects'
import { setCanvasFactory } from './canvas'
import { FakeContext } from './testing/fakeCanvas'
import { dcFor, fakeMediaClip, twoClipProject } from './testing/helpers'
import type { LayerPainter } from './types'

const fx = (over: Partial<Effect>): Effect => ({
  id: 'fx_1',
  type: 'zoomPunch',
  offset: 0,
  duration: 1,
  intensity: 1,
  params: {},
  ...over,
})
const clip = (effects: Effect[] = []): MediaClip => fakeMediaClip({ id: 'c', start: 2, duration: 4, effects })
const marker: LayerPainter = (dc) => dc.ctx.fillRect(0, 0, 1, 1)

afterEach(() => setCanvasFactory())

describe('effect timing', () => {
  it('runs from clip start + offset for its duration', () => {
    const e = fx({ offset: 1, duration: 0.5 })
    expect(effectProgress(clip(), e, 2.9)).toBeNull()
    expect(effectProgress(clip(), e, 3.25)).toBeCloseTo(0.5)
    expect(effectProgress(clip(), e, 3.5)).toBeNull()
  })

  it('wraps only running effects, first effect innermost', () => {
    const c = clip([
      fx({ id: 'a', type: 'blur' }),
      fx({ id: 'b', type: 'blackAndWhite' }),
      fx({ id: 'z', offset: 3 }),
    ])
    const { dc, fake } = dcFor(twoClipProject(), 2.5)
    withEffects(marker, c, 2.5)(dc)
    const f = fake.calls('fillRect')[0]!.filter
    expect(f).toMatch(/^grayscale\(1\) contrast\([\d.]+\) blur\(24\.00px\)$/)
  })
})

describe('zoomPunch', () => {
  it('peaks early and settles back to normal', () => {
    expect(zoomPunchAmount(0)).toBe(0)
    expect(zoomPunchAmount(0.15)).toBeCloseTo(1)
    expect(zoomPunchAmount(1)).toBeCloseTo(0)
    expect(zoomPunchAmount(0.5)).toBeLessThan(1)
  })
  it('scales about the clip centre', () => {
    const { dc, fake } = dcFor(twoClipProject(), 2.15)
    EFFECTS.zoomPunch(dc, marker, fx({}), 0.15, clip())
    const m = fake.calls('fillRect')[0]!.m
    expect(m[0]).toBeCloseTo(1.35)
    // the frame centre stays put
    expect(m[0] * 540 + m[4]).toBeCloseTo(540)
  })
})

describe('shake', () => {
  it('is the same for the same frame and seed, different across frames', () => {
    const p = twoClipProject()
    const a = shakeOffset(dcFor(p, 1.0).dc, 42, 1)
    const b = shakeOffset(dcFor(p, 1.01).dc, 42, 1) // same frame at 30 fps
    const c = shakeOffset(dcFor(p, 1.1).dc, 42, 1)
    expect(a).toEqual(b)
    expect(a).not.toEqual(c)
    expect(Math.abs(a.dx)).toBeLessThanOrEqual(0.04 * 1080)
  })
  it('does nothing at zero intensity', () => {
    expect(shakeOffset(dcFor(twoClipProject(), 1).dc, 1, 0)).toEqual({ dx: 0, dy: 0, rotate: 0 })
  })
})

describe('flash', () => {
  it('washes white strongest at the start of the window', () => {
    expect(flashAlpha(0, 1)).toBe(1)
    expect(flashAlpha(1, 1)).toBe(0)
    const { dc, fake } = dcFor(twoClipProject(), 2)
    EFFECTS.flash(dc, marker, fx({ type: 'flash', params: { color: '#ff00ff' } }), 0.2, clip())
    const wash = fake.calls('fillRect')[1]!
    expect(wash.fillStyle).toBe('#ff00ff')
    expect(wash.alpha).toBeCloseTo(0.64)
  })
})

describe('filters', () => {
  it('blur scales with frame size and honours params.radius', () => {
    const p = twoClipProject()
    p.settings.width = 540
    p.settings.height = 960
    const { dc, fake } = dcFor(p, 2)
    EFFECTS.blur(dc, marker, fx({ type: 'blur', params: { radius: 10 } }), 0.5, clip())
    expect(fake.calls('fillRect')[0]!.filter).toBe('blur(5.00px)')
  })
  it('colorAdjust maps params to CSS filters', () => {
    const { dc, fake } = dcFor(twoClipProject(), 2)
    EFFECTS.colorAdjust(
      dc,
      marker,
      fx({ params: { brightness: 1.2, contrast: 0.9, saturation: 1.5, hue: 20 } }),
      0,
      clip(),
    )
    expect(fake.calls('fillRect')[0]!.filter).toBe(
      'brightness(1.2) contrast(0.9) saturate(1.5) hue-rotate(20deg)',
    )
  })
  it('slowZoom pushes in across the window', () => {
    const { dc, fake } = dcFor(twoClipProject(), 2)
    EFFECTS.slowZoom(dc, marker, fx({ intensity: 0.5 }), 1, clip())
    expect(fake.calls('fillRect')[0]!.m[0]).toBeCloseTo(1.1)
  })
})

describe('glitch', () => {
  it('draws through scratch canvases and slices onto the frame', () => {
    const scratch: FakeContext[] = []
    setCanvasFactory((w, h) => {
      const ctx = new FakeContext(w, h, 'scratch')
      scratch.push(ctx)
      return { canvas: ctx.canvas as never, ctx: ctx.asContext }
    })
    const { dc, fake } = dcFor(twoClipProject(), 2.5)
    EFFECTS.glitch(dc, marker, fx({ type: 'glitch' }), 0.5, clip())
    expect(scratch.length).toBeGreaterThanOrEqual(3)
    expect(fake.calls('drawImage').length).toBeGreaterThan(2)
  })
})
