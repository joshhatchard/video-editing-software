import { describe, expect, it } from 'vitest'
import { applyEditList, clipEnd, findClip } from '@shared/engine'
import { fakeAsset, fakeMediaClip, fakeProject } from '@shared/engine/testing'
import type { Project, TextClip } from '@shared/schema'
import { DEFAULT_TRANSFORM, TextStyle } from '@shared/schema'
import {
  cutsOnTrack,
  editPoints,
  freeSlot,
  laneOf,
  nextEditPoint,
  planDelete,
  planMove,
  planSplit,
  planTrim,
  prevEditPoint,
  trimBounds,
} from './ops'

/** Main track: a [0,5) b [5,10) c [12,20) of a 30 s clip; one music clip; one text clip. */
function project(): Project {
  const p = fakeProject()
  const main = p.tracks[0]!
  main.clips = [
    fakeMediaClip({ id: 'a', start: 0, duration: 5, sourceIn: 2 }),
    fakeMediaClip({ id: 'b', start: 5, duration: 5, sourceIn: 10 }),
    fakeMediaClip({ id: 'c', start: 12, duration: 8, sourceIn: 20 }),
  ]
  p.media.push({ ...fakeAsset('med_music', 60), kind: 'audio', role: 'music' })
  p.media.push({ ...fakeAsset('med_img', 0), kind: 'image', role: 'meme', hasAudio: false })
  p.tracks[4]!.clips = [fakeMediaClip({ id: 'm', mediaId: 'med_music', start: 0, duration: 20, sourceIn: 0 })]
  const text: TextClip = {
    id: 't',
    type: 'text',
    role: 'text',
    text: 'hi',
    start: 2,
    duration: 3,
    style: TextStyle.parse({}),
    transform: DEFAULT_TRANSFORM,
    animationIn: 'pop',
    animationOut: 'none',
  }
  p.tracks[2]!.clips = [text]
  return p
}

const ids = (p: Project, track = 0) => p.tracks[track]!.clips.map((c) => `${c.id}@${c.start}`)

describe('laneOf / track kinds', () => {
  it('maps clips to lanes', () => {
    const p = project()
    expect(laneOf(p, findClip(p, 'a')!.clip)).toBe('video')
    expect(laneOf(p, findClip(p, 'm')!.clip)).toBe('audio')
    expect(laneOf(p, findClip(p, 't')!.clip)).toBe('text')
  })
})

describe('planMove', () => {
  it('moves a single clip into empty space', () => {
    const p = project()
    const plan = planMove(p, 'c', ['c'], 22)
    expect(plan.ok).toBe(true)
    expect(plan.ops).toEqual([{ op: 'moveClip', clipId: 'c', start: 22 }])
    expect(ids(applyEditList(p, plan.ops).project)).toEqual(['a@0', 'b@5', 'c@22'])
  })

  it('slides to the nearest free gap instead of landing on a clip', () => {
    const p = project()
    // c (8 s) dropped at 4 would overlap a and b; nearest free start is 10 (after b) — the gap before c's old spot.
    const plan = planMove(p, 'c', ['c'], 4)
    expect(plan.ok).toBe(true)
    expect(plan.placements[0]!.start).toBe(10)
  })

  it('changes track when the kind matches and refuses mismatched tracks', () => {
    const p = project()
    const cutaways = p.tracks[1]!.id
    const ok = planMove(p, 'b', ['b'], 5, cutaways)
    expect(ok.ops).toEqual([{ op: 'moveClip', clipId: 'b', start: 5, trackId: cutaways }])
    const r = applyEditList(p, ok.ops)
    expect(r.results[0]!.ok).toBe(true)
    expect(findClip(r.project, 'b')!.track.id).toBe(cutaways)

    const bad = planMove(p, 'b', ['b'], 5, p.tracks[4]!.id)
    expect(bad.ok).toBe(false)
    expect(bad.ops).toEqual([])
  })

  it('refuses locked tracks', () => {
    const p = project()
    p.tracks[0]!.locked = true
    expect(planMove(p, 'a', ['a'], 3).ok).toBe(false)
    p.tracks[0]!.locked = false
    p.tracks[1]!.locked = true
    expect(planMove(p, 'a', ['a'], 3, p.tracks[1]!.id).ok).toBe(false)
  })

  it('returns no ops when nothing changes', () => {
    const p = project()
    expect(planMove(p, 'a', ['a'], 0).ops).toEqual([])
  })

  it('moves several clips by the same delta, rightmost first when moving right', () => {
    const p = project()
    const plan = planMove(p, 'a', ['a', 'b'], 1)
    expect(plan.ok).toBe(true)
    expect(plan.ops.map((o) => (o as { clipId: string }).clipId)).toEqual(['b', 'a'])
    const r = applyEditList(p, plan.ops)
    expect(r.results.every((x) => x.ok)).toBe(true)
    expect(ids(r.project)).toEqual(['a@1', 'b@6', 'c@12'])
  })

  it('stops a group at zero and refuses to land a group on still clips', () => {
    const p = project()
    const left = planMove(p, 'b', ['b', 'c'], 0)
    // a sits at [0,5), so b can't go left of 5: delta is clamped by zero only, which lands on a.
    expect(left.ok).toBe(false)
    const right = planMove(p, 'a', ['a', 'b'], 4) // b would end at 14, over c at 12
    expect(right.ok).toBe(false)
    const fine = planMove(p, 'b', ['b', 'c'], 6)
    expect(fine.ok).toBe(true)
    expect(ids(applyEditList(p, fine.ops).project)).toEqual(['a@0', 'b@6', 'c@13'])
  })

  it('moves clips across tracks in one group', () => {
    const p = project()
    const plan = planMove(p, 'c', ['c', 'm'], 13)
    expect(plan.ok).toBe(true)
    const r = applyEditList(p, plan.ops).project
    expect(findClip(r, 'c')!.clip.start).toBe(13)
    expect(findClip(r, 'm')!.clip.start).toBe(1)
  })
})

describe('freeSlot', () => {
  it('finds the closest gap that fits', () => {
    const p = project()
    const main = p.tracks[0]!
    const probe = fakeMediaClip({ id: 'x', start: 0, duration: 2 })
    expect(freeSlot(main, probe, 10.5, new Set())).toBe(10)
    expect(freeSlot(main, probe, 3, new Set())).toBe(10) // nothing fits near 3; the 10–12 gap is closest
    expect(freeSlot(main, probe, 25, new Set())).toBe(25)
  })
})

describe('trimBounds / planTrim', () => {
  it('limits the start edge by the previous clip and by source time', () => {
    const p = project()
    // b starts at 5, right after a: can't go left at all.
    expect(trimBounds(p, 'b', 'start')).toEqual({ min: 5, max: 10 - 1 / 30 })
    // c has 2 s of gap before it and sourceIn 20, so the gap limits it.
    expect(trimBounds(p, 'c', 'start')!.min).toBe(10)
    // a has sourceIn 2, so it could extend 2 s left, but the timeline starts at 0.
    expect(trimBounds(p, 'a', 'start')!.min).toBe(0)
  })

  it('limits the end edge by the next clip and by the file length', () => {
    const p = project()
    expect(trimBounds(p, 'b', 'end')!.max).toBe(12)
    // c: sourceIn 20 in a 30 s file, so at most 10 s long → end 22.
    expect(trimBounds(p, 'c', 'end')!.max).toBe(22)
    // Text has no source limit.
    expect(trimBounds(p, 't', 'end')!.max).toBe(Infinity)
  })

  it('lets stills stretch past their (zero) duration', () => {
    const p = project()
    p.tracks[1]!.clips = [
      fakeMediaClip({ id: 'img', mediaId: 'med_img', start: 3, duration: 2, sourceIn: 0 }),
    ]
    expect(trimBounds(p, 'img', 'end')!.max).toBe(Infinity)
    expect(trimBounds(p, 'img', 'start')!.min).toBe(0)
  })

  it('clamps and emits trimClip ops that the engine accepts', () => {
    const p = project()
    const end = planTrim(p, 'b', 'end', 50)
    expect(end.ops).toEqual([{ op: 'trimClip', clipId: 'b', duration: 7 }])
    const start = planTrim(p, 'c', 'start', 14)
    expect(start.ops).toEqual([{ op: 'trimClip', clipId: 'c', start: 14 }])
    const r = applyEditList(p, [...end.ops, ...start.ops]).project
    expect(findClip(r, 'b')!.clip.duration).toBe(7)
    const c = findClip(r, 'c')!.clip
    expect(c.start).toBe(14)
    expect(c.duration).toBe(6)
    expect(c.type === 'media' && c.sourceIn).toBe(22)
  })

  it('never trims a clip shorter than one frame', () => {
    const p = project()
    const plan = planTrim(p, 'a', 'end', -10)
    expect(plan.duration).toBeCloseTo(1 / 30)
  })

  it('refuses locked tracks', () => {
    const p = project()
    p.tracks[0]!.locked = true
    expect(planTrim(p, 'a', 'end', 3).ok).toBe(false)
  })
})

describe('planSplit', () => {
  it('splits every clip under the playhead when nothing under it is selected', () => {
    const p = project()
    const ops = planSplit(p, [], 3)
    expect(ops.map((o) => (o as { clipId: string }).clipId).sort()).toEqual(['a', 'm', 't'])
  })

  it('splits only the selected clips under the playhead', () => {
    const p = project()
    expect(planSplit(p, ['a'], 3)).toEqual([{ op: 'splitClip', clipId: 'a', at: 3 }])
    // Selected clip elsewhere: falls back to all under the playhead.
    expect(planSplit(p, ['c'], 3)).toHaveLength(3)
  })

  it('ignores edges and locked tracks', () => {
    const p = project()
    expect(planSplit(p, ['a'], 5).map((o) => (o as { clipId: string }).clipId)).toEqual(['m'])
    p.tracks[4]!.locked = true
    expect(planSplit(p, [], 15)).toEqual([{ op: 'splitClip', clipId: 'c', at: 15 }])
  })
})

describe('planDelete', () => {
  it('ripple deletes several clips without throwing later ones off', () => {
    const p = project()
    const ops = planDelete(p, ['a', 'b'], true)
    expect(ops.map((o) => (o as { clipId: string }).clipId)).toEqual(['b', 'a'])
    const r = applyEditList(p, ops).project
    expect(ids(r)).toEqual(['c@2'])
  })

  it('plain delete leaves the gap', () => {
    const p = project()
    const r = applyEditList(p, planDelete(p, ['b'], false)).project
    expect(ids(r)).toEqual(['a@0', 'c@12'])
  })

  it('skips clips on locked tracks', () => {
    const p = project()
    p.tracks[4]!.locked = true
    expect(planDelete(p, ['m', 'a'], false)).toEqual([{ op: 'deleteClip', clipId: 'a', ripple: false }])
  })
})

describe('edit points', () => {
  it('lists unique clip edges and walks them', () => {
    const p = project()
    expect(editPoints(p)).toEqual([0, 2, 5, 10, 12, 20])
    expect(nextEditPoint(p, 5)).toBe(10)
    expect(prevEditPoint(p, 5)).toBe(2)
    expect(prevEditPoint(p, 0)).toBe(0)
    expect(nextEditPoint(p, 20)).toBe(20)
  })
})

describe('cutsOnTrack', () => {
  it('finds touching clips and their transitions', () => {
    const p = project()
    const main = p.tracks[0]!
    p.transitions.push({
      id: 'tr1',
      type: 'flash',
      trackId: main.id,
      fromClipId: 'a',
      toClipId: 'b',
      duration: 0.3,
      params: {},
    })
    const cuts = cutsOnTrack(p, main)
    expect(cuts).toEqual([{ trackId: main.id, fromClipId: 'a', toClipId: 'b', time: 5, transitionId: 'tr1' }])
    expect(clipEnd(findClip(p, 'b')!.clip)).toBe(10) // b → c has a gap, so no cut there
  })
})
