import { describe, expect, it } from 'vitest'
import type { EditOp, Project } from '../schema'
import { applyEditList } from './applyEditList'
import { projectProblems } from './invariants'
import { fakeProject } from './testing'

const run = (p: Project, ops: EditOp[]) => {
  const r = applyEditList(p, ops)
  expect(r.results.filter((x) => !x.ok)).toEqual([])
  expect(projectProblems(r.project)).toEqual([])
  return r.project
}
const main = (p: Project) => p.tracks[0]!.clips[0]!
function withText(): { p: Project; textId: string } {
  const p = run(fakeProject(), [{ op: 'addText', text: 'POV', start: 0, duration: 3, role: 'text' }])
  return { p, textId: p.tracks.find((t) => t.kind === 'text')!.clips[0]!.id }
}

describe('setClipProps', () => {
  it('sets fit, ducking and part of the transform on a media clip', () => {
    const p = run(fakeProject(), [
      {
        op: 'setClipProps',
        clipId: 'clip_main',
        fit: 'contain',
        ducking: true,
        transform: { scale: 1.2, y: 0.4 },
      },
    ])
    expect(main(p)).toMatchObject({
      fit: 'contain',
      ducking: true,
      transform: { x: 0.5, y: 0.4, scale: 1.2, rotation: 0, opacity: 1 },
    })
  })

  it('sets animations and transform on a text clip', () => {
    const { p, textId } = withText()
    const next = run(p, [
      {
        op: 'setClipProps',
        clipId: textId,
        animationIn: 'slideUp',
        animationOut: 'fade',
        transform: { rotation: -8 },
      },
    ])
    const text = next.tracks.find((t) => t.kind === 'text')!.clips[0]!
    expect(text).toMatchObject({
      animationIn: 'slideUp',
      animationOut: 'fade',
      transform: { rotation: -8, y: 0.5 },
    })
  })

  it('refuses fields that do not fit the clip kind, without half-applying', () => {
    const { p, textId } = withText()
    const r = applyEditList(p, [
      { op: 'setClipProps', clipId: textId, label: 'x', fit: 'contain' },
      { op: 'setClipProps', clipId: textId, volume: 0 },
      { op: 'setClipProps', clipId: 'clip_main', label: 'x', animationIn: 'pop' },
    ])
    expect(r.results.map((x) => x.ok)).toEqual([false, false, false])
    expect(r.results[0]!.error).toMatch(/fit doesn't apply to text clips/)
    expect(r.project).toBe(p)
  })

  it('refuses a transform the schema would reject when the op skipped it', () => {
    const r = applyEditList(fakeProject(), [
      { op: 'setClipProps', clipId: 'clip_main', transform: { scale: 0 } },
      { op: 'setClipProps', clipId: 'clip_main', transform: { opacity: 1.5 } },
    ])
    expect(r.results.map((x) => x.ok)).toEqual([false, false])
  })

  it('a patch with undefined fields does not blank anything', () => {
    const p = run(fakeProject(), [
      { op: 'setClipProps', clipId: 'clip_main', transform: { x: 0.3, y: undefined } },
    ])
    expect(main(p).transform).toEqual({ x: 0.3, y: 0.5, scale: 1, rotation: 0, opacity: 1 })
  })

  it('caps fades at the clip length', () => {
    const p = run(fakeProject(), [{ op: 'setClipProps', clipId: 'clip_main', fadeIn: 99 }])
    expect(main(p)).toMatchObject({ fadeIn: 30 })
  })
})

describe('updateText style patches', () => {
  it('change only the fields given', () => {
    const { p, textId } = withText()
    const next = run(p, [
      { op: 'updateText', clipId: textId, style: { color: '#000000', fontSize: undefined } },
    ])
    const text = next.tracks.find((t) => t.kind === 'text')!.clips[0]!
    expect(text.type === 'text' && [text.style.color, text.style.fontSize]).toEqual(['#000000', 0.045])
  })
})

describe('setTrackProps', () => {
  it('renames, mutes, hides and sets volume', () => {
    const p0 = fakeProject()
    const music = p0.tracks.find((t) => t.name === 'Music')!
    const p = run(p0, [
      { op: 'setTrackProps', trackId: music.id, name: '  Beat  ', muted: true, hidden: true, volume: 0.4 },
    ])
    expect(p.tracks.find((t) => t.id === music.id)).toMatchObject({
      name: 'Beat',
      muted: true,
      hidden: true,
      volume: 0.4,
    })
  })

  it('a locked track keeps its clips: edits on it fail, ripples pass it by, unlocking works', () => {
    const p0 = fakeProject()
    const footage = p0.tracks[0]!
    let p = run(p0, [{ op: 'setTrackProps', trackId: footage.id, locked: true }])
    const r = applyEditList(p, [
      { op: 'splitClip', clipId: 'clip_main', at: 5 },
      { op: 'deleteClip', clipId: 'clip_main', ripple: true },
      { op: 'setClipProps', clipId: 'clip_main', volume: 0.5 },
      { op: 'cutTimeline', start: 1, end: 2, ripple: true, trackIds: [footage.id] },
    ])
    expect(r.results.map((x) => x.ok)).toEqual([false, false, false, false])
    expect(r.results[0]!.error).toMatch(/locked/)
    expect(r.project.tracks[0]!.clips).toEqual(p.tracks[0]!.clips)
    p = run(p, [{ op: 'setTrackProps', trackId: footage.id, locked: false }])
    p = run(p, [{ op: 'splitClip', clipId: 'clip_main', at: 5 }])
    expect(p.tracks[0]!.clips).toHaveLength(2)
  })

  it('cannot move a clip onto a locked track', () => {
    const p0 = fakeProject()
    const cutaways = p0.tracks[1]!
    const p = run(p0, [
      {
        op: 'insertMedia',
        mediaId: 'med_a',
        start: 0,
        sourceIn: 0,
        duration: 1,
        placement: 'overlay',
        muteOriginal: false,
      },
      { op: 'setTrackProps', trackId: cutaways.id, locked: true },
    ])
    const other = run(p, [{ op: 'addText', text: 'x', start: 5, duration: 1, role: 'text' }])
    const textId = other.tracks.find((t) => t.kind === 'text')!.clips[0]!.id
    const r = applyEditList(other, [{ op: 'moveClip', clipId: textId, start: 10, trackId: cutaways.id }])
    expect(r.results[0]!.error).toMatch(/locked/)
  })

  it('refuses an unknown track, an empty name and a bad volume', () => {
    const p = fakeProject()
    const r = applyEditList(p, [
      { op: 'setTrackProps', trackId: 'trk_nope', muted: true },
      { op: 'setTrackProps', trackId: p.tracks[0]!.id, name: '   ' },
      { op: 'setTrackProps', trackId: p.tracks[0]!.id, volume: 7 },
    ])
    expect(r.results.map((x) => x.ok)).toEqual([false, false, false])
  })
})
