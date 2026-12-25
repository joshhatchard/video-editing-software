import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EffectType, TransitionType } from '@shared/schema'
import { drawFrame } from './drawFrame'
import { EFFECTS } from './effects'
import { TRANSITIONS } from './transitions'
import { setCanvasFactory } from './canvas'
import { FakeContext, apply } from './testing/fakeCanvas'
import {
  FakeFrames,
  captionTrack,
  dcFor,
  fakeAsset,
  fakeMediaClip,
  textClip,
  twoClipProject,
} from './testing/helpers'

beforeEach(() =>
  setCanvasFactory((w, h) => {
    const ctx = new FakeContext(w, h, 'scratch')
    return { canvas: ctx.canvas as never, ctx: ctx.asContext }
  }),
)
afterEach(() => setCanvasFactory())

describe('drawFrame', () => {
  it('fills the background and leaves the context as it found it', () => {
    const p = twoClipProject()
    p.settings.background = '#112233'
    const { dc, fake } = dcFor(p, 1)
    drawFrame(dc)
    expect(fake.ops[0]).toMatchObject({ op: 'fillRect', fillStyle: '#112233', args: [0, 0, 1080, 1920] })
    expect(fake.depth).toBe(0)
  })

  it('draws the clip frame for the mapped source time', () => {
    const p = twoClipProject()
    const frames = new FakeFrames()
    const { dc, fake } = dcFor(p, 6, frames)
    drawFrame(dc)
    expect(frames.requests).toEqual([{ mediaId: 'med_a', sourceTime: 21 }])
    expect(fake.calls('drawImage')).toHaveLength(1)
  })

  it('covers the frame with a landscape source (crops the sides)', () => {
    const p = twoClipProject()
    const { dc, fake } = dcFor(p, 1, new FakeFrames({ med_a: [1920, 1080] }))
    drawFrame(dc)
    const d = fake.calls('drawImage')[0]!
    const [, x, y, w, h] = d.args as number[]
    expect(h).toBeCloseTo(1920)
    expect(w).toBeCloseTo(3413.33, 1)
    // centred on the frame
    const [cx, cy] = apply(d.m, x! + w! / 2, y! + h! / 2)
    expect(cx).toBeCloseTo(540)
    expect(cy).toBeCloseTo(960)
  })

  it('contains with letterboxing and applies the transform', () => {
    const p = twoClipProject()
    const c = p.tracks[0]!.clips[0]!
    if (c.type === 'media') {
      c.fit = 'contain'
      c.transform = { x: 0.25, y: 0.5, scale: 0.5, rotation: 0, opacity: 0.4 }
    }
    const { dc, fake } = dcFor(p, 1, new FakeFrames({ med_a: [1920, 1080] }))
    drawFrame(dc)
    const d = fake.calls('drawImage')[0]!
    const [, x, y, w, h] = d.args as number[]
    expect(w).toBeCloseTo(1080)
    expect(h).toBeCloseTo(607.5)
    expect(d.alpha).toBeCloseTo(0.4)
    expect(d.m[0]).toBeCloseTo(0.5)
    expect(apply(d.m, x! + w! / 2, y! + h! / 2)[0]).toBeCloseTo(270)
  })

  it('fades the picture in and out with fadeIn/fadeOut', () => {
    const p = twoClipProject()
    const c = p.tracks[0]!.clips[0]!
    if (c.type === 'media') Object.assign(c, { fadeIn: 1, fadeOut: 2 })
    const alphaAt = (t: number) => {
      const { dc, fake } = dcFor(p, t)
      drawFrame(dc)
      return fake.calls('drawImage')[0]?.alpha ?? 0
    }
    expect(alphaAt(0)).toBe(0)
    expect(alphaAt(0.5)).toBeCloseTo(0.5)
    expect(alphaAt(2)).toBe(1)
    expect(alphaAt(4.5)).toBeCloseTo(0.25)
  })

  it('draws nothing for a frame that is not ready', () => {
    const p = twoClipProject()
    const { dc, fake } = dcFor(p, 1, new FakeFrames({}, new Set(['med_a'])))
    drawFrame(dc)
    expect(fake.calls('drawImage')).toHaveLength(0)
  })

  it('stacks cutaways above the main track, then text, then captions', () => {
    const p = twoClipProject()
    p.media.push(fakeAsset('med_m', 3))
    p.tracks[1]!.clips.push(
      fakeMediaClip({ id: 'meme', start: 0, duration: 2, mediaId: 'med_m', sourceIn: 0 }),
    )
    p.tracks[2]!.clips.push(textClip({ text: 'HEADLINE', role: 'headline', duration: 10 }))
    p.captions.push(captionTrack())
    const frames = new FakeFrames()
    const { dc, fake } = dcFor(p, 0.6, frames)
    drawFrame(dc)
    const labels = fake.ops
      .filter((o) => o.op === 'drawImage' || o.op === 'fillText')
      .map((o) => (o.op === 'drawImage' ? (o.args[0] as { label: string }).label.split('@')[0] : o.args[0]))
    expect(labels).toEqual(['med_a', 'med_m', 'HEADLINE', 'this', 'is', 'wild'])
  })

  it('is deterministic: same input, same draw calls (preview == export)', () => {
    const p = twoClipProject()
    const clip = p.tracks[0]!.clips[0]!
    if (clip.type === 'media') {
      clip.effects = EffectType.options.map((type, i) => ({
        id: `fx_${i}`,
        type,
        offset: 0.5,
        duration: 2,
        intensity: 0.8,
        params: {},
      }))
    }
    p.transitions.push({
      id: 'tr_g',
      type: 'glitch',
      trackId: p.tracks[0]!.id,
      fromClipId: 'clip_a',
      toClipId: 'clip_b',
      duration: 0.5,
      params: {},
    })
    for (const t of [1.2, 4.9, 5.1]) {
      const a = dcFor(p, t)
      const b = dcFor(p, t)
      drawFrame(a.dc)
      drawFrame(b.dc)
      expect(a.fake.ops).toEqual(b.fake.ops)
    }
  })
})

describe('registries', () => {
  it('cover every effect and transition type in the schema', () => {
    expect(Object.keys(EFFECTS).sort()).toEqual([...EffectType.options].sort())
    expect(Object.keys(TRANSITIONS).sort()).toEqual([...TransitionType.options].sort())
  })

  it.each(EffectType.options)('effect %s changes the frame mid-window', (type) => {
    const p = twoClipProject()
    const base = dcFor(p, 1)
    drawFrame(base.dc)
    const clip = p.tracks[0]!.clips[0]!
    if (clip.type === 'media')
      clip.effects = [{ id: 'fx', type, offset: 0.5, duration: 1, intensity: 1, params: { brightness: 1.3 } }]
    const fx = dcFor(p, 0.6)
    drawFrame(fx.dc)
    expect(fx.fake.ops).not.toEqual(base.fake.ops)
    expect(fx.fake.depth).toBe(0)
  })

  it.each(TransitionType.options)('transition %s draws both clips across its window', (type) => {
    const p = twoClipProject()
    p.transitions.push({
      id: 'tr',
      type,
      trackId: p.tracks[0]!.id,
      fromClipId: 'clip_a',
      toClipId: 'clip_b',
      duration: 0.6,
      params: {},
    })
    const seen = new Set<number>()
    for (let t = 4.7; t < 5.3; t += 1 / 30) {
      const frames = new FakeFrames()
      const { dc, fake } = dcFor(p, t, frames)
      drawFrame(dc)
      expect(fake.depth).toBe(0)
      for (const r of frames.requests) seen.add(Math.round(r.sourceTime))
    }
    // from-clip handles (source ~5) and to-clip (source ~20) are both requested during the window
    expect([...seen].some((s) => s <= 5)).toBe(true)
    expect([...seen].some((s) => s >= 19)).toBe(true)
  })
})
