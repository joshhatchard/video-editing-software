// @vitest-environment jsdom
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeMediaClip, fakeProject } from '@shared/engine/testing'
import { useEditor } from '../../store/editor'
import { HEADER_W, RULER_H } from './layout'
import { Timeline } from './Timeline'
import { useTimelineUi } from './uiState'

vi.mock('../../lib/api', () => ({
  api: {
    media: {
      url: async (p: string) => `media://local${p}`,
      waveform: async () => Array.from({ length: 300 }, (_, i) => (i % 10) / 10),
    },
  },
}))

beforeAll(() => {
  // jsdom has no canvas; the waveform just skips drawing.
  HTMLCanvasElement.prototype.getContext = (() => null) as never
})

beforeEach(() => {
  const p = fakeProject()
  p.media[0]!.thumbnailPath = '/cache/thumb.jpg'
  p.tracks[0]!.clips = [
    fakeMediaClip({ id: 'a', start: 0, duration: 5 }),
    fakeMediaClip({ id: 'b', start: 10, duration: 5 }),
  ]
  useEditor.getState().load(p, null)
  useEditor.setState({ zoom: 80, playing: false })
  useTimelineUi.setState({ snapping: true, shuttleRate: 0 })
})

afterEach(cleanup)

const clip = (id: string) => document.querySelector(`[data-clip-id="${id}"]`) as HTMLElement
const mainClips = () => useEditor.getState().project.tracks[0]!.clips

/** jsdom has no DragEvent, so give the generic event its pointer position by hand. */
function dragEvent(kind: 'dragOver' | 'drop', el: Element, x: number, y: number, dataTransfer: object) {
  const ev = createEvent[kind](el, { dataTransfer })
  Object.defineProperties(ev, { clientX: { value: x }, clientY: { value: y } })
  fireEvent(el, ev)
}

function drag(el: Element, from: number, to: number, y = 0) {
  fireEvent.pointerDown(el, { button: 0, clientX: from, clientY: y, pointerId: 1 })
  fireEvent.pointerMove(window, { clientX: (from + to) / 2, clientY: y, pointerId: 1 })
  fireEvent.pointerMove(window, { clientX: to, clientY: y, pointerId: 1 })
  fireEvent.pointerUp(window, { clientX: to, clientY: y, pointerId: 1 })
}

describe('<Timeline>', () => {
  it('draws a row per track and a block per clip', () => {
    render(<Timeline />)
    expect(screen.getAllByTestId('timeline-track')).toHaveLength(5)
    expect(screen.getAllByTestId('timeline-clip')).toHaveLength(2)
    expect(clip('b').style.left).toBe('800px')
    expect(clip('b').style.width).toBe('400px')
  })

  it('shows thumbnails and waveforms from the media pipeline', async () => {
    render(<Timeline />)
    await waitFor(() => expect(screen.getAllByTestId('clip-waveform')).toHaveLength(2))
    expect(clip('a').innerHTML).toContain('media://local/cache/thumb.jpg')
  })

  it('selects on click and splits with S', () => {
    render(<Timeline />)
    fireEvent.pointerDown(clip('a'), { button: 0, clientX: 10 })
    fireEvent.pointerUp(window, { clientX: 10 })
    expect(useEditor.getState().selectedClipIds).toEqual(['a'])
    act(() => useEditor.getState().setTime(2))
    fireEvent.keyDown(window, { key: 's' })
    expect(mainClips().map((c) => [c.start, c.duration])).toEqual([
      [0, 2],
      [2, 3],
      [10, 5],
    ])
  })

  it('ignores shortcuts while typing in a field', () => {
    render(
      <>
        <input data-testid="field" />
        <Timeline />
      </>,
    )
    act(() => useEditor.getState().setTime(2))
    fireEvent.keyDown(screen.getByTestId('field'), { key: 's' })
    expect(mainClips()).toHaveLength(2)
  })

  it('drags a clip to a new time in one undo step', () => {
    render(<Timeline />)
    drag(clip('b'), 900, 820) // −80 px = −1 s
    expect(mainClips().find((c) => c.id === 'b')!.start).toBe(9)
    useEditor.getState().undo()
    expect(mainClips().find((c) => c.id === 'b')!.start).toBe(10)
  })

  it('snaps a dragged clip to a neighbour edge', () => {
    render(<Timeline />)
    drag(clip('b'), 900, 900 - 80 * 4.95) // lands 0.05 s from a's end
    expect(mainClips().find((c) => c.id === 'b')!.start).toBe(5)
  })

  it('trims with the end handle, clamped to the next clip', () => {
    render(<Timeline />)
    const handle = clip('a').querySelector('[data-testid="trim-end"]')!
    drag(handle, 400, 480)
    expect(mainClips()[0]!.duration).toBe(6)
    drag(clip('a').querySelector('[data-testid="trim-end"]')!, 480, 2000)
    expect(mainClips()[0]!.duration).toBe(10) // stops at b
  })

  it('trims with the start handle, moving the source in point', () => {
    render(<Timeline />)
    drag(clip('b').querySelector('[data-testid="trim-start"]')!, 800, 960) // +2 s
    const b = mainClips().find((c) => c.id === 'b')!
    expect(b.start).toBe(12)
    expect(b.duration).toBe(3)
    expect(b.type === 'media' && b.sourceIn).toBe(12)
  })

  it('scrubs the playhead from the ruler', () => {
    render(<Timeline />)
    fireEvent.pointerDown(screen.getByTestId('timeline-ruler'), { button: 0, clientX: HEADER_W + 3 * 80 })
    fireEvent.pointerUp(window, {})
    expect(useEditor.getState().time).toBe(3)
    expect(screen.getByTestId('timeline-playhead').style.left).toBe(`${HEADER_W + 240}px`)
  })

  it('locks a track, which blocks dragging its clips', () => {
    render(<Timeline />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Lock track' })[0]!)
    expect(useEditor.getState().project.tracks[0]!.locked).toBe(true)
    drag(clip('b'), 900, 820)
    expect(mainClips().find((c) => c.id === 'b')!.start).toBe(10)
    useEditor.getState().undo()
    expect(useEditor.getState().project.tracks[0]!.locked).toBe(false)
  })

  it('adds and removes a transition at a cut', () => {
    act(() => useEditor.getState().apply([{ op: 'moveClip', clipId: 'b', start: 5 }], 'Move'))
    render(<Timeline />)
    fireEvent.click(screen.getByTestId('add-transition'))
    expect(useEditor.getState().project.transitions).toHaveLength(1)
    expect(screen.getByTestId('transition-marker')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove fade transition' }))
    expect(useEditor.getState().project.transitions).toHaveLength(0)
  })

  it('ripple deletes from the toolbar', () => {
    render(<Timeline />)
    act(() => useEditor.getState().select(['a']))
    fireEvent.click(screen.getByRole('button', { name: 'Ripple delete (Shift+Delete)' }))
    expect(mainClips().map((c) => `${c.id}@${c.start}`)).toEqual(['b@5'])
  })

  it('mutes and hides tracks through setTrackProps, one undo step each', () => {
    render(<Timeline />)
    fireEvent.click(screen.getAllByRole('button', { name: 'Mute track' })[0]!)
    fireEvent.click(screen.getAllByRole('button', { name: 'Hide track' })[0]!)
    expect(useEditor.getState().project.tracks[0]).toMatchObject({ muted: true, hidden: true })
    useEditor.getState().undo()
    expect(useEditor.getState().project.tracks[0]).toMatchObject({ muted: true, hidden: false })
  })

  it('renames a track on double-click (Enter saves, Esc cancels)', () => {
    render(<Timeline />)
    fireEvent.doubleClick(screen.getByText('Cutaways'))
    const input = screen.getByRole('textbox', { name: 'Track name' })
    fireEvent.change(input, { target: { value: '  Memes ' } })
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.blur(input)
    expect(useEditor.getState().project.tracks[1]!.name).toBe('Memes')
    fireEvent.doubleClick(screen.getByText('Memes'))
    const again = screen.getByRole('textbox', { name: 'Track name' })
    fireEvent.change(again, { target: { value: 'Nope' } })
    fireEvent.keyDown(again, { key: 'Escape' })
    fireEvent.blur(again)
    expect(useEditor.getState().project.tracks[1]!.name).toBe('Memes')
    // Typing in the name box never triggers timeline shortcuts.
    expect(mainClips()).toHaveLength(2)
  })

  it('box-selects clips by dragging on empty space', () => {
    render(<Timeline />)
    const lane = clip('a').parentElement!
    const y = RULER_H + 20
    fireEvent.pointerDown(lane, { button: 0, clientX: HEADER_W + 4.5 * 80, clientY: y })
    fireEvent.pointerMove(window, { clientX: HEADER_W + 8 * 80, clientY: y + 5 })
    expect(screen.getByTestId('selection-box')).toBeTruthy()
    expect(useEditor.getState().selectedClipIds).toEqual(['a'])
    fireEvent.pointerMove(window, { clientX: HEADER_W + 11 * 80, clientY: y + 5 })
    fireEvent.pointerUp(window, { clientX: HEADER_W + 11 * 80, clientY: y + 5 })
    expect(useEditor.getState().selectedClipIds).toEqual(['a', 'b'])
    expect(screen.queryByTestId('selection-box')).toBeNull()
  })

  it('a click on empty space clears the selection and moves the playhead', () => {
    render(<Timeline />)
    act(() => useEditor.getState().select(['a']))
    const lane = clip('a').parentElement!
    fireEvent.pointerDown(lane, { button: 0, clientX: HEADER_W + 7 * 80, clientY: RULER_H + 10 })
    fireEvent.pointerUp(window, { clientX: HEADER_W + 7 * 80, clientY: RULER_H + 10 })
    expect(useEditor.getState().selectedClipIds).toEqual([])
    expect(useEditor.getState().time).toBe(7)
  })

  it('ripple trims with Shift held on an edge', () => {
    act(() => useEditor.getState().apply([{ op: 'moveClip', clipId: 'b', start: 5 }], 'Move'))
    render(<Timeline />)
    const handle = clip('a').querySelector('[data-testid="trim-end"]')!
    fireEvent.pointerDown(handle, { button: 0, clientX: 400, shiftKey: true })
    fireEvent.pointerMove(window, { clientX: 360, shiftKey: true })
    fireEvent.pointerMove(window, { clientX: 320, shiftKey: true })
    fireEvent.pointerUp(window, { clientX: 320, shiftKey: true })
    expect(mainClips().map((c) => `${c.id}@${c.start}+${c.duration}`)).toEqual(['a@0+4', 'b@4+5'])
  })

  it('moves a clip onto another track of the same kind', () => {
    render(<Timeline />)
    const cutaways = useEditor.getState().project.tracks[1]!.id
    drag(clip('b'), 900, 900, RULER_H + 30)
    fireEvent.pointerDown(clip('b'), { button: 0, clientX: 900, clientY: RULER_H + 30 })
    fireEvent.pointerMove(window, { clientX: 905, clientY: RULER_H + 60 + 20 })
    fireEvent.pointerUp(window, { clientX: 905, clientY: RULER_H + 60 + 20 })
    const project = useEditor.getState().project
    expect(project.tracks[1]!.clips.map((c) => c.id)).toEqual(['b'])
    expect(project.tracks[1]!.id).toBe(cutaways)
  })

  it('shows where a bin item would land and places it on drop', async () => {
    render(<Timeline />)
    const payload = JSON.stringify({ source: 'project', mediaId: 'med_a', name: 'med_a.mp4' })
    const dataTransfer = {
      types: ['application/x-cutroom-media', 'text/plain'],
      getData: (t: string) => (t === 'application/x-cutroom-media' ? payload : ''),
      files: [],
      dropEffect: 'none',
    }
    const scroller = screen.getByTestId('timeline-scroller')
    const y = RULER_H + 60 + 10 // Cutaways row
    dragEvent('dragOver', scroller, HEADER_W + 6 * 80, y, dataTransfer)
    expect(screen.getByTestId('drop-indicator').style.left).toBe(`${HEADER_W + 480}px`)
    await act(async () => {
      dragEvent('drop', scroller, HEADER_W + 6 * 80, y, dataTransfer)
    })
    expect(screen.queryByTestId('drop-indicator')).toBeNull()
    expect(useEditor.getState().project.tracks[1]!.clips[0]).toMatchObject({ mediaId: 'med_a', start: 6 })
  })

  it('ignores drags it cannot take', () => {
    render(<Timeline />)
    const scroller = screen.getByTestId('timeline-scroller')
    dragEvent('dragOver', scroller, HEADER_W + 80, RULER_H + 10, {
      types: ['text/plain'],
      getData: () => '',
      files: [],
    })
    expect(screen.queryByTestId('drop-indicator')).toBeNull()
  })
})
