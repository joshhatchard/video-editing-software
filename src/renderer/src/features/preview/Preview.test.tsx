// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { fakeProject } from '@shared/engine/testing'
import { useEditor } from '../../store/editor'

vi.mock('../../lib/api', () => ({ api: undefined }))
// jsdom has no 2D canvas; the panel must still mount and run its controls.
HTMLCanvasElement.prototype.getContext = (() => null) as never
HTMLMediaElement.prototype.pause = () => undefined
HTMLMediaElement.prototype.load = () => undefined

const { Preview } = await import('./Preview')

afterEach(() => {
  cleanup()
  act(() => useEditor.getState().setPlaying(false))
})

describe('Preview', () => {
  it('renders a 9:16 canvas at preview resolution and the transport', () => {
    act(() => useEditor.getState().load(fakeProject(), null))
    render(<Preview />)
    const canvas = screen.getByTestId('preview-canvas') as HTMLCanvasElement
    expect([canvas.width, canvas.height]).toEqual([720, 1280])
    expect(screen.getByTestId('preview-time').textContent).toBe('0:00.00 / 0:30.00')
  })

  it('play button and Space toggle the store play state; frame steps move the playhead', () => {
    act(() => useEditor.getState().load(fakeProject(), null))
    render(<Preview />)
    fireEvent.click(screen.getByTestId('preview-play'))
    expect(useEditor.getState().playing).toBe(true)
    fireEvent.keyDown(window, { code: 'Space' })
    expect(useEditor.getState().playing).toBe(false)
    fireEvent.click(screen.getByLabelText('Next frame'))
    expect(useEditor.getState().time).toBeCloseTo(1 / 30)
    fireEvent.click(screen.getByLabelText('Go to end'))
    expect(useEditor.getState().time).toBe(30)
  })

  it('ignores Space while typing', () => {
    act(() => useEditor.getState().load(fakeProject(), null))
    render(
      <>
        <input data-testid="field" />
        <Preview />
      </>,
    )
    fireEvent.keyDown(screen.getByTestId('field'), { code: 'Space' })
    expect(useEditor.getState().playing).toBe(false)
  })
})
