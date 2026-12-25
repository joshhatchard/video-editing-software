import { describe, expect, it } from 'vitest'
import type { Transition } from '@shared/schema'
import { TRANSITIONS, atCut } from './transitions'
import { dcFor, twoClipProject } from './testing/helpers'
import type { LayerPainter } from './types'

const tr = (over: Partial<Transition> = {}): Transition => ({
  id: 'tr_1',
  type: 'fade',
  trackId: 't',
  fromClipId: 'a',
  toClipId: 'b',
  duration: 0.4,
  params: {},
  ...over,
})
const A: LayerPainter = (dc) => dc.ctx.fillText('A', 0, 0)
const B: LayerPainter = (dc) => dc.ctx.fillText('B', 0, 0)

function run(type: Transition['type'], p: number, over: Partial<Transition> = {}) {
  const { dc, fake } = dcFor(twoClipProject(), 5)
  TRANSITIONS[type](dc, A, B, p, tr({ type, ...over }))
  return fake
}
const drawn = (fake: ReturnType<typeof run>) => fake.calls('fillText').map((o) => o.args[0])

describe('transitions', () => {
  it('atCut peaks at the midpoint', () => {
    expect(atCut(0.5)).toBe(1)
    expect(atCut(0)).toBe(0)
    expect(atCut(1)).toBe(0)
  })

  it('fade draws A then B at rising opacity', () => {
    const f = run('fade', 0.5)
    expect(drawn(f)).toEqual(['A', 'B'])
    expect(f.calls('fillText')[1]!.alpha).toBeCloseTo(0.5)
  })

  it.each(['flash', 'dipToBlack', 'dipToWhite', 'zoomPunch', 'shake'] as const)(
    '%s hard-cuts at the midpoint',
    (type) => {
      expect(drawn(run(type, 0.49))).toEqual(['A'])
      expect(drawn(run(type, 0.51))).toEqual(['B'])
    },
  )

  it('flash is fully white on the cut', () => {
    const wash = run('flash', 0.5).calls('fillRect')[0]!
    expect(wash).toMatchObject({ fillStyle: '#ffffff', alpha: 1 })
  })

  it('dipToBlack goes through black', () => {
    const wash = run('dipToBlack', 0.5).calls('fillRect')[0]!
    expect(wash).toMatchObject({ fillStyle: '#000000', alpha: 1 })
  })

  it('whip pushes A out and B in with blur at full speed', () => {
    const f = run('whip', 0.5)
    const [a, b] = f.calls('fillText')
    expect(a!.m[4]).toBeCloseTo(-540)
    expect(b!.m[4]).toBeCloseTo(540)
    expect(a!.filter).toMatch(/^blur\(36\.00px\)$/)
  })

  it('slide honours params.direction', () => {
    const f = run('slide', 0.5, { params: { direction: 'up' } })
    const [a, b] = f.calls('fillText')
    expect(a!.m[5]).toBeCloseTo(-960)
    expect(b!.m[5]).toBeCloseTo(960)
    expect(a!.filter).toBe('none')
  })

  it('zoomPunch zooms into A and lands zoomed on B', () => {
    expect(run('zoomPunch', 0.45).calls('fillText')[0]!.m[0]).toBeGreaterThan(1.3)
    expect(run('zoomPunch', 0.55).calls('fillText')[0]!.m[0]).toBeGreaterThan(1.3)
    expect(run('zoomPunch', 1).calls('fillText')[0]!.m[0]).toBeCloseTo(1)
  })
})

describe('newer transitions', () => {
  it('iris reveals B inside a growing circle', () => {
    const f = run('iris', 0.5)
    expect(f.ops.map((o) => o.op)).toEqual(['fillText', 'clip', 'fillText'])
    expect(drawn(f)).toEqual(['A', 'B'])
    expect(drawn(run('iris', 0))).toEqual(['A'])
  })

  it('split slides the two halves of A apart over B', () => {
    const f = run('split', 0.5)
    expect(drawn(f)).toEqual(['B', 'A', 'A'])
    const [, left, right] = f.calls('fillText')
    expect(left!.m[4]).toBeCloseTo(-270)
    expect(right!.m[4]).toBeCloseTo(270)
    expect(f.calls('clip')).toHaveLength(2)
  })

  it('lightLeak crossfades under a warm screen-blended sweep', () => {
    const f = run('lightLeak', 0.5)
    expect(drawn(f)).toEqual(['A', 'B'])
    const sweep = f.calls('fillRect')[0]!
    expect(sweep.composite).toBe('screen')
    expect((sweep.fillStyle as { kind: string }).kind).toBe('linear')
    expect(run('lightLeak', 0).calls('fillRect')).toHaveLength(0)
  })

  it('stretch widens A before the cut and B springs back to normal', () => {
    expect(run('stretch', 0.45).calls('fillText')[0]!.m[0]).toBeGreaterThan(2)
    expect(run('stretch', 1).calls('fillText')[0]!.m[0]).toBeCloseTo(1)
  })

  it('spin turns A away and lands B upright', () => {
    const turning = run('spin', 0.45).calls('fillText')[0]!.m
    expect(Math.abs(turning[1])).toBeGreaterThan(0.1)
    const end = run('spin', 1).calls('fillText')[0]!.m
    expect(end[1]).toBeCloseTo(0)
    expect(end[0]).toBeCloseTo(1)
  })

  it('blurDissolve blurs most in the middle', () => {
    expect(run('blurDissolve', 0.5).calls('fillText')[0]!.filter).toBe('blur(28.00px)')
    expect(run('blurDissolve', 0).calls('fillText')[0]!.filter).toBe('none')
  })
})
