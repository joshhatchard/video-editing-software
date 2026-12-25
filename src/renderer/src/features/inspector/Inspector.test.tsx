// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyEditList } from '@shared/engine'
import { fakeMediaClip, fakeProject } from '@shared/engine/testing'
import type { EditOp, MediaClip, Project, TextClip } from '@shared/schema'
import { useEditor, type EditorState } from '../../store/editor'
import { Inspector } from './Inspector'

const realApply = useEditor.getState().apply

function twoClips(): Project {
  const p = fakeProject()
  p.tracks[0]!.clips = [
    fakeMediaClip({ id: 'clip_a', start: 0, duration: 10 }),
    fakeMediaClip({ id: 'clip_b', start: 10, duration: 10 }),
  ]
  return applyEditList(p, [{ op: 'addText', text: 'Wait for it', start: 0, duration: 3, role: 'text' }])
    .project
}

const state = () => useEditor.getState()
const clip = (id: string) =>
  state()
    .project.tracks.flatMap((t) => t.clips)
    .find((c) => c.id === id)!
const textId = () => state().project.tracks.find((t) => t.kind === 'text')!.clips[0]!.id

/** Drag a slider: preview with change events, commit on release. */
function drag(label: string, value: number) {
  const el = screen.getByRole('slider', { name: label })
  fireEvent.change(el, { target: { value: String(value) } })
  fireEvent.pointerUp(el)
}

/** Records edits instead of applying them, for ops the engine may not apply yet. */
function record() {
  const calls: EditOp[][] = []
  const apply: EditorState['apply'] = (list) => {
    const ops = Array.isArray(list) ? list : list.ops
    calls.push(ops)
    return {
      project: state().project,
      changed: true,
      results: ops.map((o, index) => ({ index, op: o.op, ok: true })),
    }
  }
  useEditor.setState({ apply })
  return calls
}

beforeEach(() => {
  useEditor.setState({ apply: realApply })
  state().load(twoClips(), null)
})
afterEach(cleanup)

describe('Inspector', () => {
  it('shows the caption settings when nothing is selected', () => {
    render(<Inspector />)
    expect(screen.getByText('Select a clip to edit it.')).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Show captions' })).toBeTruthy()
  })

  it('says how many clips are selected', () => {
    state().select(['clip_a', 'clip_b'])
    render(<Inspector />)
    expect(screen.getByText(/2 clips selected/)).toBeTruthy()
  })

  describe('media clip', () => {
    beforeEach(() => state().select(['clip_b']))

    it('commits a slider drag as one undo step', () => {
      render(<Inspector />)
      const el = screen.getByRole('slider', { name: 'Volume' })
      fireEvent.change(el, { target: { value: '0.5' } })
      fireEvent.change(el, { target: { value: '0.4' } })
      expect((clip('clip_b') as MediaClip).volume).toBe(1) // still dragging
      fireEvent.pointerUp(el)
      expect((clip('clip_b') as MediaClip).volume).toBe(0.4)
      act(() => state().undo())
      expect((clip('clip_b') as MediaClip).volume).toBe(1)
    })

    it('changes speed through setClipProps', () => {
      render(<Inspector />)
      drag('Speed', 2)
      expect(clip('clip_b')).toMatchObject({ speed: 2, duration: 5 })
    })

    it('renames the clip', () => {
      render(<Inspector />)
      const input = screen.getByRole('textbox', { name: 'Label' })
      fireEvent.change(input, { target: { value: 'best take' } })
      fireEvent.blur(input)
      expect(clip('clip_b').label).toBe('best take')
    })

    it('moves and scales the picture, and switches fit, through setClipProps', () => {
      const calls = record()
      render(<Inspector />)
      drag('Scale', 1.4)
      drag('Up/down', 0.3)
      fireEvent.click(screen.getByRole('radio', { name: 'Show all' }))
      expect(calls.flat()).toEqual([
        { op: 'setClipProps', clipId: 'clip_b', transform: { scale: 1.4 } },
        { op: 'setClipProps', clipId: 'clip_b', transform: { y: 0.3 } },
        { op: 'setClipProps', clipId: 'clip_b', fit: 'contain' },
      ])
    })

    it('really moves, scales and refits the clip through the engine', () => {
      render(<Inspector />)
      drag('Scale', 1.4)
      drag('Rotation', 15)
      fireEvent.click(screen.getByRole('radio', { name: 'Show all' }))
      expect(clip('clip_b')).toMatchObject({ fit: 'contain', transform: { scale: 1.4, rotation: 15 } })
      act(() => state().undo())
      expect(clip('clip_b')).toMatchObject({ fit: 'cover' })
    })

    it('adds and removes an effect at the playhead', () => {
      state().setTime(12)
      render(<Inspector />)
      fireEvent.change(screen.getByRole('combobox', { name: 'Effect' }), { target: { value: 'shake' } })
      fireEvent.click(screen.getByRole('button', { name: 'Add' }))
      expect((clip('clip_b') as MediaClip).effects).toMatchObject([{ type: 'shake', offset: 2 }])
      fireEvent.click(screen.getByRole('button', { name: 'Remove Shake' }))
      expect((clip('clip_b') as MediaClip).effects).toEqual([])
    })

    it('sets the transition into the clip and its length, then clears it', () => {
      render(<Inspector />)
      expect(screen.queryByRole('combobox', { name: 'Out of clip' })).toBeNull()
      fireEvent.change(screen.getByRole('combobox', { name: 'Into clip' }), {
        target: { value: 'zoomPunch' },
      })
      expect(state().project.transitions).toMatchObject([
        { type: 'zoomPunch', fromClipId: 'clip_a', toClipId: 'clip_b' },
      ])
      drag('Length', 0.6)
      expect(state().project.transitions).toMatchObject([{ type: 'zoomPunch', duration: 0.6 }])
      fireEvent.change(screen.getByRole('combobox', { name: 'Into clip' }), { target: { value: 'none' } })
      expect(state().project.transitions).toEqual([])
    })
  })

  describe('text clip', () => {
    beforeEach(() => state().select([textId()]))

    it('edits the words on Enter', () => {
      render(<Inspector />)
      const box = screen.getByRole('textbox', { name: 'Text' })
      fireEvent.change(box, { target: { value: 'Nobody: me:' } })
      fireEvent.keyDown(box, { key: 'Enter' })
      expect((clip(textId()) as TextClip).text).toBe('Nobody: me:')
    })

    it('applies a style preset and shows it as chosen', () => {
      render(<Inspector />)
      fireEvent.click(screen.getByRole('radio', { name: 'Headline bar' }))
      expect((clip(textId()) as TextClip).style).toMatchObject({
        backgroundColor: '#ffffff',
        color: '#000000',
      })
      expect(screen.getByRole('radio', { name: 'Headline bar' }).getAttribute('aria-checked')).toBe('true')
    })

    it('changes colour, outline and capitals', () => {
      render(<Inspector />)
      fireEvent.change(screen.getByLabelText('Colour'), { target: { value: '#ff00aa' } })
      fireEvent.click(screen.getByRole('switch', { name: 'Capitals' }))
      expect((clip(textId()) as TextClip).style).toMatchObject({ color: '#ff00aa', uppercase: true })
    })

    it('turns on an outline sized relative to the text and adjusts its width', () => {
      render(<Inspector />)
      fireEvent.click(screen.getByRole('switch', { name: 'Outline' }))
      expect((clip(textId()) as TextClip).style.strokeWidth).toBe(0.08)
      drag('Outline width', 0.15)
      expect((clip(textId()) as TextClip).style.strokeWidth).toBe(0.15)
    })

    it('labels clip fades as sound fades', () => {
      state().select(['clip_a'])
      render(<Inspector />)
      expect(screen.getByRole('slider', { name: 'Sound fade in' })).toBeTruthy()
    })

    it('changes position and animation through setClipProps', () => {
      const id = textId()
      const calls = record()
      render(<Inspector />)
      drag('Up/down', 0.8)
      fireEvent.change(screen.getByRole('combobox', { name: 'Comes in' }), { target: { value: 'slideUp' } })
      expect(calls.flat()).toEqual([
        { op: 'setClipProps', clipId: id, transform: { y: 0.8 } },
        { op: 'setClipProps', clipId: id, animationIn: 'slideUp' },
      ])
    })
  })

  it('really animates text through the engine', () => {
    state().select([textId()])
    render(<Inspector />)
    fireEvent.change(screen.getByRole('combobox', { name: 'Goes out' }), { target: { value: 'fade' } })
    drag('Up/down', 0.2)
    expect(clip(textId())).toMatchObject({ animationOut: 'fade', transform: { y: 0.2 } })
  })

  describe('captions', () => {
    it('sends setCaptions for each control', () => {
      const calls = record()
      render(<Inspector />)
      fireEvent.click(screen.getByRole('switch', { name: 'Show captions' }))
      fireEvent.click(screen.getByRole('radio', { name: 'Whole sentence' }))
      fireEvent.click(screen.getByRole('radio', { name: 'Top' }))
      fireEvent.change(screen.getByLabelText('Spoken word'), { target: { value: '#00ffcc' } })
      expect(calls.flat()).toEqual([
        { op: 'setCaptions', enabled: true },
        { op: 'setCaptions', enabled: true, mode: 'phrase' },
        { op: 'setCaptions', enabled: true, y: 0.2 },
        { op: 'setCaptions', enabled: true, highlightColor: '#00ffcc' },
      ])
    })

    it('applies a caption look in one step', () => {
      const calls = record()
      render(<Inspector />)
      fireEvent.click(screen.getByRole('radio', { name: 'White boxed' }))
      expect(calls).toHaveLength(1)
      expect(calls[0]).toEqual([
        expect.objectContaining({
          op: 'setCaptions',
          enabled: true,
          mode: 'phrase',
          style: expect.objectContaining({ backgroundColor: '#ffffff' }),
        }),
      ])
    })

    it('shows the engine error when an op is refused', () => {
      const apply: EditorState['apply'] = (list) => {
        const ops = Array.isArray(list) ? list : list.ops
        return {
          project: state().project,
          changed: false,
          results: ops.map((o, index) => ({
            index,
            op: o.op,
            ok: false,
            error: "'setCaptions' is not implemented yet",
          })),
        }
      }
      useEditor.setState({ apply })
      render(<Inspector />)
      fireEvent.click(screen.getByRole('switch', { name: 'Show captions' }))
      expect(screen.getByRole('alert').textContent).toBe("'setCaptions' is not implemented yet")
    })
  })
})
