import { describe, expect, it } from 'vitest'
import type { Clip, EditOp, Keyframe, Project } from '../schema'
import { applyEditList } from './applyEditList'
import { projectProblems } from './invariants'
import { ease, sliceKeyframes, transformAt, valueAt } from './keyframes'
import { addMediaAssets } from './media'
import { fakeAsset, fakeProject } from './testing'

const lin = (t: number, value: number): Keyframe => ({ t, value, easing: 'linear' })
const run = (p: Project, ops: EditOp[]) => {
  const r = applyEditList(p, ops)
  expect(r.results.filter((x) => !x.ok)).toEqual([])
  expect(projectProblems(r.project)).toEqual([])
  return r.project
}
const mainClips = (p: Project) => p.tracks[0]!.clips
/** The transform shown at timeline time `t` by whichever main clip covers it. */
const shown = (p: Project, t: number) => {
  const c = mainClips(p).find((x) => x.start <= t + 1e-9 && t < x.start + x.duration - 1e-9) as Clip
  return transformAt(c, t)
}

/** fakeProject whose 30 s main clip zooms 1 → 2 over 0–10 s and slides x 0.5 → 0.2 over 10–20 s, all linear. */
function animated(): Project {
  return run(fakeProject(), [
    {
      op: 'setKeyframes',
      clipId: 'clip_main',
      keyframes: { scale: [lin(0, 1), lin(10, 2)], x: [lin(10, 0.5), lin(20, 0.2)] },
    },
  ])
}

describe('easing and evaluation', () => {
  it('eases start at 0, end at 1 and move one way', () => {
    for (const e of ['linear', 'easeIn', 'easeOut', 'easeInOut'] as const) {
      expect(ease(e, 0)).toBe(0)
      expect(ease(e, 1)).toBe(1)
      let last = -1
      for (let u = 0; u <= 1; u += 0.05) {
        expect(ease(e, u)).toBeGreaterThanOrEqual(last)
        last = ease(e, u)
      }
    }
    expect(ease('easeIn', 0.5)).toBeLessThan(0.5)
    expect(ease('easeOut', 0.5)).toBeGreaterThan(0.5)
    expect([ease('hold', 0.99), ease('hold', 1)]).toEqual([0, 1])
  })

  it('valueAt holds the ends and interpolates between keys', () => {
    const keys = [lin(1, 10), { t: 3, value: 20, easing: 'hold' as const }, lin(5, 0)]
    expect(valueAt(keys, 0)).toBe(10)
    expect(valueAt(keys, 2)).toBe(15)
    expect(valueAt(keys, 4.9)).toBe(20) // hold until the next key
    expect(valueAt(keys, 5)).toBe(0)
    expect(valueAt(keys, 9)).toBe(0)
  })

  it('transformAt mixes keyframed and static properties', () => {
    const p = animated()
    const c = mainClips(p)[0]!
    expect(transformAt(mainClips(fakeProject())[0]!, 3)).toBe(mainClips(fakeProject())[0]!.transform)
    expect(transformAt(c, 5)).toMatchObject({ scale: 1.5, x: 0.5, y: 0.5, opacity: 1 })
    expect(transformAt(c, 15)).toMatchObject({ scale: 2, x: 0.35 })
  })

  it('clamps opacity and keeps scale positive at evaluation time', () => {
    const c = { ...mainClips(fakeProject())[0]!, keyframes: { opacity: [lin(0, 0), lin(1, 1)] } }
    expect(transformAt(c, -5).opacity).toBe(0)
    const overshoot = { ...c, keyframes: { scale: [lin(0, -1)] } }
    expect(transformAt(overshoot, 0).scale).toBeGreaterThan(0)
  })
})

describe('setKeyframes', () => {
  it('sorts keys, fills easing and keeps properties it does not mention', () => {
    let p = animated()
    p = run(p, [{ op: 'setKeyframes', clipId: 'clip_main', keyframes: { opacity: [lin(2, 1), lin(0, 0)] } }])
    const kf = mainClips(p)[0]!.keyframes!
    expect(kf.opacity!.map((k) => k.t)).toEqual([0, 2])
    expect(kf.scale).toHaveLength(2)
    expect(kf.x).toHaveLength(2)
  })

  it('an empty list makes a property static, and the field goes when nothing is animated', () => {
    let p = run(animated(), [{ op: 'setKeyframes', clipId: 'clip_main', keyframes: { scale: [] } }])
    expect(Object.keys(mainClips(p)[0]!.keyframes!)).toEqual(['x'])
    p = run(p, [{ op: 'setKeyframes', clipId: 'clip_main', keyframes: { x: [] } }])
    expect('keyframes' in mainClips(p)[0]!).toBe(false)
  })

  it('works on text clips too', () => {
    let p = run(fakeProject(), [{ op: 'addText', text: 'POV', start: 0, duration: 3, role: 'text' }])
    const text = p.tracks.find((t) => t.kind === 'text')!.clips[0]!
    p = run(p, [{ op: 'setKeyframes', clipId: text.id, keyframes: { y: [lin(0, 0.9), lin(0.3, 0.5)] } }])
    expect(transformAt(p.tracks.find((t) => t.kind === 'text')!.clips[0]!, 0.15).y).toBeCloseTo(0.7)
  })

  it('refuses bad keyframes and leaves the clip as it was', () => {
    const p = animated()
    const bad: EditOp[] = [
      { op: 'setKeyframes', clipId: 'clip_main', keyframes: { scale: [lin(40, 1)] } },
      { op: 'setKeyframes', clipId: 'clip_main', keyframes: { scale: [lin(1, 1), lin(1, 2)] } },
      { op: 'setKeyframes', clipId: 'clip_main', keyframes: { opacity: [lin(0, 1.5)] } },
      { op: 'setKeyframes', clipId: 'clip_main', keyframes: { scale: [lin(0, 0)] } },
      { op: 'setKeyframes', clipId: 'clip_main', keyframes: {} },
      {
        op: 'setKeyframes',
        clipId: 'clip_main',
        keyframes: { x: Array.from({ length: 65 }, (_, i) => lin(i * 0.1, 0.5)) },
      },
      { op: 'setKeyframes', clipId: 'nope', keyframes: { x: [] } },
    ]
    const r = applyEditList(p, bad)
    expect(r.results.every((x) => !x.ok)).toBe(true)
    expect(r.project).toBe(p)
  })
})

describe('animation follows edits', () => {
  const samples = Array.from({ length: 30 }, (_, i) => i + 0.5)

  it('splitting leaves the motion on screen unchanged', () => {
    const before = animated()
    let after = run(before, [{ op: 'splitClip', clipId: 'clip_main', at: 5 }])
    after = run(after, [{ op: 'splitClip', clipId: mainClips(after)[1]!.id, at: 15 }])
    expect(mainClips(after)).toHaveLength(3)
    for (const t of samples) {
      const [a, b] = [shown(after, t), shown(before, t)]
      for (const k of ['x', 'y', 'scale', 'rotation', 'opacity'] as const) expect(a[k]).toBeCloseTo(b[k], 9)
    }
  })

  it('a cut keeps the motion of the footage that stays', () => {
    const before = animated()
    const after = run(before, [{ op: 'cutSource', mediaId: 'med_a', sourceStart: 4, sourceEnd: 12 }])
    for (const t of samples) {
      const src = t < 4 ? t : t + 8 // where this moment's footage sat before the cut
      if (src >= 30) continue
      const a = shown(after, t)
      const b = shown(before, src)
      expect(a.scale).toBeCloseTo(b.scale, 9)
      expect(a.x).toBeCloseTo(b.x, 9)
    }
  })

  it('trimming the start moves keys with the footage, extending it back restores them', () => {
    let p = run(animated(), [{ op: 'trimClip', clipId: 'clip_main', start: 5 }])
    expect(shown(p, 5).scale).toBeCloseTo(1.5)
    p = run(p, [{ op: 'trimClip', clipId: 'clip_main', start: 2 }])
    expect(shown(p, 7).scale).toBeCloseTo(1.7)
  })

  it('trimming the end drops keys past it', () => {
    const p = run(animated(), [{ op: 'trimClip', clipId: 'clip_main', duration: 15 }])
    const kf = mainClips(p)[0]!.keyframes!
    expect(Math.max(...kf.x!.map((k) => k.t))).toBeLessThanOrEqual(15)
    expect(shown(p, 14.5).x).toBeCloseTo(0.5 - 0.3 * 0.45)
  })

  it('sliceKeyframes keeps a held value when only one moment is left', () => {
    expect(sliceKeyframes({ scale: [lin(0, 1), lin(1, 2)] }, 3, 4)).toEqual({ scale: [lin(0, 2)] })
    expect(sliceKeyframes({ scale: [lin(5, 3)] }, 0, 2)).toEqual({ scale: [lin(0, 3)] })
    expect(sliceKeyframes(undefined, 0, 2)).toBeUndefined()
  })
})

describe('speed', () => {
  function withExtras(): Project {
    const base = addMediaAssets(fakeProject(), [{ ...fakeAsset('med_meme', 3), role: 'meme' }])
    return run(base, [
      { op: 'splitClip', clipId: 'clip_main', at: 10 },
      { op: 'addText', text: 'headline', start: 0, duration: 30, role: 'headline' },
      {
        op: 'insertMedia',
        mediaId: 'med_meme',
        start: 20,
        sourceIn: 0,
        duration: 2,
        placement: 'overlay',
        muteOriginal: false,
      },
    ])
  }
  const cutaway = (p: Project) => p.tracks.find((t) => t.name === 'Cutaways')!.clips[0]!
  const headline = (p: Project) => p.tracks.find((t) => t.kind === 'text')!.clips[0]!

  it('slowing a main clip down pushes everything after it later', () => {
    const p0 = withExtras()
    const first = mainClips(p0)[0]!
    const p = run(p0, [{ op: 'setClipProps', clipId: first.id, speed: 0.5 }])
    expect(mainClips(p).map((c) => [c.start, c.duration])).toEqual([
      [0, 20],
      [20, 20],
    ])
    expect(cutaway(p).start).toBe(30) // after the slowed clip: moved by the extra 10 s
    expect(headline(p).duration).toBe(40)
  })

  it('speeding up closes the gap and other tracks follow', () => {
    const p0 = withExtras()
    const second = mainClips(p0)[1]!
    const p = run(p0, [{ op: 'setClipProps', clipId: second.id, speed: 2 }])
    expect(mainClips(p).map((c) => [c.start, c.duration])).toEqual([
      [0, 10],
      [10, 10],
    ])
    expect([cutaway(p).start, cutaway(p).duration]).toEqual([15, 1]) // stays over the same footage
    expect(headline(p).duration).toBe(20)
  })

  it('stretches keyframes and effects with the footage', () => {
    let p = run(animated(), [
      {
        op: 'addEffect',
        clipId: 'clip_main',
        effect: { type: 'zoomPunch', offset: 4, duration: 1, intensity: 0.6, params: {} },
      },
    ])
    p = run(p, [{ op: 'setClipProps', clipId: 'clip_main', speed: 2 }])
    const c = mainClips(p)[0]!
    expect(c.duration).toBe(15)
    expect(c.keyframes!.scale!.map((k) => k.t)).toEqual([0, 5])
    expect(c.type === 'media' && c.effects[0]).toMatchObject({ offset: 2, duration: 0.5 })
  })

  it('refuses speeds outside 0.5x–2x even when the op skipped the schema', () => {
    const r = applyEditList(fakeProject(), [{ op: 'setClipProps', clipId: 'clip_main', speed: 3 }])
    expect(r.results[0]!.error).toMatch(/between 0.5x and 2x/)
  })
})
