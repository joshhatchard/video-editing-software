import { beforeEach, describe, expect, it } from 'vitest'
import { fakeMediaClip, fakeProject } from '@shared/engine/testing'
import { useEditor } from '../../store/editor'
import { runTimelineAction } from './actions'
import { useTimelineUi } from './uiState'

const run = (a: Parameters<typeof runTimelineAction>[0]) => runTimelineAction(a, { viewportWidth: 1000 })
const main = () => useEditor.getState().project.tracks[0]!.clips

beforeEach(() => {
  const p = fakeProject()
  p.tracks[0]!.clips = [
    fakeMediaClip({ id: 'a', start: 0, duration: 5 }),
    fakeMediaClip({ id: 'b', start: 5, duration: 5 }),
  ]
  useEditor.getState().load(p, null)
  useEditor.setState({ zoom: 80, playing: false })
  useTimelineUi.setState({ snapping: true, shuttleRate: 0 })
})

describe('timeline actions', () => {
  it('splits at the playhead as one undo step', () => {
    useEditor.getState().setTime(2)
    expect(run('split')).toBe(true)
    expect(main().map((c) => [c.start, c.duration])).toEqual([
      [0, 2],
      [2, 3],
      [5, 5],
    ])
    useEditor.getState().undo()
    expect(main()).toHaveLength(2)
  })

  it('does nothing when there is nothing to split', () => {
    useEditor.getState().setTime(5)
    expect(run('split')).toBe(false)
  })

  it('deletes and ripple deletes the selection', () => {
    useEditor.getState().select(['a'])
    expect(run('rippleDelete')).toBe(true)
    expect(main().map((c) => `${c.id}@${c.start}`)).toEqual(['b@0'])
    expect(useEditor.getState().selectedClipIds).toEqual([])
    useEditor.getState().undo()
    useEditor.getState().select(['a'])
    run('delete')
    expect(main().map((c) => `${c.id}@${c.start}`)).toEqual(['b@5'])
  })

  it('steps frames, seconds and cuts, staying inside the edit', () => {
    run('frameForward')
    expect(useEditor.getState().time).toBeCloseTo(1 / 30)
    run('secondForward')
    expect(useEditor.getState().time).toBeCloseTo(1 + 1 / 30)
    run('nextEdit')
    expect(useEditor.getState().time).toBe(5)
    run('end')
    expect(useEditor.getState().time).toBe(10)
    run('secondForward')
    expect(useEditor.getState().time).toBe(10)
    run('prevEdit')
    expect(useEditor.getState().time).toBe(5)
    run('home')
    expect(useEditor.getState().time).toBe(0)
    run('frameBack')
    expect(useEditor.getState().time).toBe(0)
  })

  it('nudges selected clips by frames, refusing overlaps', () => {
    useEditor.getState().select(['b'])
    expect(run('nudgeRightMore')).toBe(true)
    expect(main()[1]!.start).toBeCloseTo(5 + 10 / 30)
    expect(run('nudgeLeftMore')).toBe(true)
    expect(main()[1]!.start).toBeCloseTo(5)
    useEditor.getState().select(['a'])
    expect(run('nudgeRight')).toBe(false) // would hit b; single clip slides back to where it is
  })

  it('runs the J/K/L shuttle and play/pause', () => {
    run('shuttleForward')
    expect(useTimelineUi.getState().shuttleRate).toBe(1)
    expect(useEditor.getState().playing).toBe(true)
    run('shuttleForward')
    expect(useTimelineUi.getState().shuttleRate).toBe(2)
    expect(useEditor.getState().playing).toBe(false)
    run('shuttleBack')
    expect(useTimelineUi.getState().shuttleRate).toBe(-1)
    run('shuttleStop')
    expect(useTimelineUi.getState().shuttleRate).toBe(0)
    run('playPause')
    expect(useEditor.getState().playing).toBe(true)
    run('playPause')
    expect(useEditor.getState().playing).toBe(false)
  })

  it('zooms, fits and toggles snapping', () => {
    run('zoomIn')
    expect(useEditor.getState().zoom).toBe(100)
    run('zoomOut')
    expect(useEditor.getState().zoom).toBe(80)
    run('zoomFit')
    expect(useEditor.getState().zoom).toBeCloseTo(92)
    run('toggleSnap')
    expect(useTimelineUi.getState().snapping).toBe(false)
  })

  it('selects all clips on unlocked tracks and clears', () => {
    run('selectAll')
    expect(useEditor.getState().selectedClipIds).toEqual(['a', 'b'])
    expect(run('deselect')).toBe(true)
    expect(useEditor.getState().selectedClipIds).toEqual([])
    expect(run('deselect')).toBe(false)
  })
})
