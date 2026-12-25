import { describe, expect, it } from 'vitest'
import { applyEditList, findClip } from '@shared/engine'
import { fakeMediaClip, fakeProject } from '@shared/engine/testing'
import type { Project } from '@shared/schema'
import { edgeScrollSpeed } from './geometry'
import { RULER_H, rowBands, trackAtContentY, tracksInBand } from './layout'
import { clipsInBox, planRippleTrim } from './ops'

function project(): Project {
  const p = fakeProject()
  p.tracks[0]!.clips = [
    fakeMediaClip({ id: 'a', start: 0, duration: 5, sourceIn: 2 }),
    fakeMediaClip({ id: 'b', start: 5, duration: 5, sourceIn: 10 }),
    fakeMediaClip({ id: 'c', start: 12, duration: 4, sourceIn: 20 }),
  ]
  p.tracks[1]!.clips = [fakeMediaClip({ id: 'x', start: 6, duration: 2 })]
  return p
}
const starts = (p: Project) =>
  p.tracks[0]!.clips.map((c) => `${c.id}@${+c.start.toFixed(4)}+${+c.duration.toFixed(4)}`)

describe('planRippleTrim', () => {
  it('shortens the end and pulls later clips left', () => {
    const p = project()
    const plan = planRippleTrim(p, 'a', 'end', 3)
    expect(plan.shifts).toEqual([
      { clipId: 'b', trackId: p.tracks[0]!.id, start: 3 },
      { clipId: 'c', trackId: p.tracks[0]!.id, start: 10 },
    ])
    const r = applyEditList(p, plan.ops)
    expect(r.results.every((x) => x.ok)).toBe(true)
    expect(starts(r.project)).toEqual(['a@0+3', 'b@3+5', 'c@10+4'])
    // Other tracks are left alone.
    expect(findClip(r.project, 'x')!.clip.start).toBe(6)
  })

  it('lengthens the end and pushes later clips right, up to the file length', () => {
    const p = project()
    const r = applyEditList(p, planRippleTrim(p, 'a', 'end', 7).ops)
    expect(r.results.every((x) => x.ok)).toBe(true)
    expect(starts(r.project)).toEqual(['a@0+7', 'b@7+5', 'c@14+4'])
    // a starts at source 2 in a 30 s file: at most 28 s long.
    expect(planRippleTrim(p, 'a', 'end', 100).duration).toBe(28)
  })

  it('cuts the head without moving the clip, closing the gap', () => {
    const p = project()
    const plan = planRippleTrim(p, 'b', 'start', 7)
    const r = applyEditList(p, plan.ops)
    expect(r.results.every((x) => x.ok)).toBe(true)
    expect(starts(r.project)).toEqual(['a@0+5', 'b@5+3', 'c@10+4'])
    const b = findClip(r.project, 'b')!.clip
    expect(b.type === 'media' && b.sourceIn).toBe(12)
  })

  it('brings back the head as far as the source allows', () => {
    const p = project()
    const plan = planRippleTrim(p, 'a', 'start', 0) // already at 0: nothing changes
    expect(plan.ops).toEqual([])
    // b has sourceIn 10: dragging its start left by 3 restores 3 s and pushes c right.
    const grow = planRippleTrim(p, 'b', 'start', 2)
    const r = applyEditList(p, grow.ops)
    expect(r.results.every((x) => x.ok)).toBe(true)
    expect(starts(r.project)).toEqual(['a@0+5', 'b@5+8', 'c@15+4'])
  })

  it('keeps at least a frame and refuses locked tracks', () => {
    const p = project()
    expect(planRippleTrim(p, 'a', 'end', 0).duration).toBeCloseTo(1 / 30)
    p.tracks[0]!.locked = true
    expect(planRippleTrim(p, 'a', 'end', 3).ok).toBe(false)
  })
})

describe('box selection', () => {
  it('finds rows by content y', () => {
    const p = project()
    const bands = rowBands(p.tracks)
    expect(bands[0]).toEqual({ trackId: p.tracks[0]!.id, top: RULER_H, bottom: RULER_H + 60 })
    expect(trackAtContentY(p.tracks, 10)).toBeUndefined()
    expect(trackAtContentY(p.tracks, RULER_H + 61)).toBe(p.tracks[1]!.id)
    expect(tracksInBand(p.tracks, RULER_H + 70, RULER_H + 10)).toEqual([p.tracks[0]!.id, p.tracks[1]!.id])
  })

  it('selects clips touching the box on the chosen tracks, skipping locked ones', () => {
    const p = project()
    const both = [p.tracks[0]!.id, p.tracks[1]!.id]
    expect(clipsInBox(p, both, 4.5, 7)).toEqual(['a', 'b', 'x'])
    expect(clipsInBox(p, [p.tracks[0]!.id], 11, 10.5)).toEqual([])
    p.tracks[1]!.locked = true
    expect(clipsInBox(p, both, 4.5, 7)).toEqual(['a', 'b'])
  })
})

describe('edgeScrollSpeed', () => {
  it('scrolls near and past the edges only', () => {
    expect(edgeScrollSpeed(500, 100, 1000)).toBe(0)
    expect(edgeScrollSpeed(990, 100, 1000)).toBeGreaterThan(0)
    expect(edgeScrollSpeed(1100, 100, 1000)).toBe(24)
    expect(edgeScrollSpeed(110, 100, 1000)).toBeLessThan(0)
    expect(edgeScrollSpeed(0, 100, 1000)).toBe(-24)
    expect(edgeScrollSpeed(50, 0, 60)).toBe(0) // too narrow to scroll
  })
})
