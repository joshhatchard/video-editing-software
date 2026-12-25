import { describe, expect, it } from 'vitest'
import { applyEditList } from './applyEditList'
import { fakeMediaClip, fakeProject } from './testing'
import { projectDuration } from './timeline'
import { EditList } from '../schema'

describe('applyEditList', () => {
  it('cutSource removes source time from the main track and ripples', () => {
    const p = fakeProject()
    const { project, results } = applyEditList(p, [
      { op: 'cutSource', mediaId: 'med_a', sourceStart: 5, sourceEnd: 7 },
    ])
    expect(results[0]).toMatchObject({ ok: true })
    const clips = project.tracks[0]!.clips
    expect(clips).toHaveLength(2)
    expect(clips[0]).toMatchObject({ start: 0, duration: 5, sourceIn: 0 })
    expect(clips[1]).toMatchObject({ start: 5, duration: 23, sourceIn: 7 })
    expect(projectDuration(project)).toBeCloseTo(28)
    expect(p.tracks[0]!.clips).toHaveLength(1) // input untouched
  })

  it('cutSource shifts later clips on other tracks', () => {
    const p = fakeProject()
    p.tracks[1]!.clips.push(
      fakeMediaClip({ id: 'clip_meme', mediaId: 'med_a', start: 20, duration: 2, sourceIn: 0 }),
    )
    const { project } = applyEditList(p, [
      { op: 'cutSource', mediaId: 'med_a', sourceStart: 2, sourceEnd: 5 },
    ])
    expect(project.tracks[1]!.clips[0]!.start).toBeCloseTo(17)
  })

  it('several cuts in one list all land', () => {
    const p = fakeProject()
    const { project } = applyEditList(p, [
      { op: 'cutSource', mediaId: 'med_a', sourceStart: 1, sourceEnd: 2 },
      { op: 'cutSource', mediaId: 'med_a', sourceStart: 10, sourceEnd: 12 },
    ])
    expect(projectDuration(project)).toBeCloseTo(27)
    expect(project.tracks[0]!.clips.map((c) => c.type === 'media' && c.sourceIn)).toEqual([0, 2, 12])
  })

  it('reports a failing op and still applies the rest', () => {
    const { results, changed } = applyEditList(fakeProject(), [
      { op: 'deleteClip', clipId: 'nope', ripple: false },
      { op: 'splitClip', clipId: 'clip_main', at: 10 },
    ])
    expect(results.map((r) => r.ok)).toEqual([false, true])
    expect(changed).toBe(true)
  })

  it('adds a transition only between adjacent clips and drops it when a clip goes', () => {
    let p = applyEditList(fakeProject(), [{ op: 'splitClip', clipId: 'clip_main', at: 10 }]).project
    const [a, b] = p.tracks[0]!.clips
    p = applyEditList(p, [
      { op: 'addTransition', fromClipId: a!.id, toClipId: b!.id, type: 'flash', duration: 0.2 },
    ]).project
    expect(p.transitions).toHaveLength(1)
    p = applyEditList(p, [{ op: 'deleteClip', clipId: b!.id, ripple: false }]).project
    expect(p.transitions).toHaveLength(0)
  })

  it('places a headline text clip at the top', () => {
    const { project } = applyEditList(fakeProject(), [
      { op: 'addText', text: 'POV: you film 40 takes', start: 0, duration: 30, role: 'headline' },
    ])
    const text = project.tracks.find((t) => t.kind === 'text')!.clips[0]!
    expect(text).toMatchObject({ type: 'text', role: 'headline' })
    expect(text.type === 'text' && text.transform.y).toBeLessThan(0.3)
  })

  it('accepts AI-shaped JSON once parsed by the schema', () => {
    const raw = {
      summary: 'Tightened.',
      ops: [{ op: 'cutSource', mediaId: 'med_a', sourceStart: 0, sourceEnd: 1, cause: 'dead-air-start' }],
    }
    const list = EditList.parse(raw)
    expect(applyEditList(fakeProject(), list).changed).toBe(true)
  })
})
