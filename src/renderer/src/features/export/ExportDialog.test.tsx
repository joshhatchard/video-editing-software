// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeProject } from '@shared/engine/testing'
import type { RenderJob } from '@shared/schema'
import { useEditor } from '../../store/editor'

const listeners: ((j: RenderJob) => void)[] = []
const mockApi = {
  app: { saveFile: vi.fn(), revealInFolder: vi.fn() },
  render: { start: vi.fn(), cancel: vi.fn() },
  on: {
    renderProgress: (cb: (j: RenderJob) => void) => {
      listeners.push(cb)
      return () => listeners.splice(listeners.indexOf(cb), 1)
    },
  },
}
vi.mock('../../lib/api', () => ({ api: mockApi }))

const { ExportDialog } = await import('./ExportDialog')

const push = (j: RenderJob) => act(() => listeners.forEach((l) => l(j)))

describe('ExportDialog', () => {
  let job: RenderJob
  beforeEach(() => {
    useEditor.getState().load(fakeProject(), null)
    mockApi.app.saveFile.mockResolvedValue('/out/Test')
    job = {
      id: 'job_1',
      projectId: 'p',
      outputPath: '/out/Test.mp4',
      preset: { width: 1080, height: 1920, fps: 30, crf: 18, audioBitrateKbps: 192, container: 'mp4' },
      status: 'queued',
      progress: 0,
    }
    mockApi.render.start.mockImplementation(async () => job)
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
    listeners.length = 0
  })

  it('exports with the chosen settings, shows progress, cancels', async () => {
    render(<ExportDialog onClose={() => undefined} />)
    fireEvent.click(screen.getByRole('radio', { name: /720 × 1280/ }))
    fireEvent.click(screen.getByRole('radio', { name: /Standard/ }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Export' })))

    expect(mockApi.app.saveFile).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: 'Test.mp4' }))
    const [, path, preset] = mockApi.render.start.mock.calls[0]!
    expect(path).toBe('/out/Test.mp4')
    expect(preset).toMatchObject({ width: 720, height: 1280, crf: 22 })

    push({ ...job, status: 'rendering-frames', progress: 0.42 })
    expect(screen.getByText('Rendering frames…')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('42')
    expect((screen.getByRole('button', { name: 'Close' }) as HTMLButtonElement).disabled).toBe(true)

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Cancel export' })))
    expect(mockApi.render.cancel).toHaveBeenCalledWith('job_1')
    push({ ...job, status: 'cancelled', progress: 0.42 })
    expect(screen.getByText('Export cancelled')).toBeTruthy()
  })

  it('offers Show in folder when done', async () => {
    render(<ExportDialog onClose={() => undefined} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Export' })))
    push({ ...job, status: 'done', progress: 1 })
    expect(screen.getByText('Test.mp4')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Show in folder/ }))
    expect(mockApi.app.revealInFolder).toHaveBeenCalledWith('/out/Test.mp4')
  })

  it('keeps events that arrive before render.start resolves', async () => {
    mockApi.render.start.mockImplementation(async () => {
      listeners.forEach((l) => l({ ...job, status: 'mixing-audio', progress: 0.05 }))
      return job
    })
    render(<ExportDialog onClose={() => undefined} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Export' })))
    expect(screen.getByText('Mixing audio…')).toBeTruthy()
  })

  it('shows the error and lets you try again', async () => {
    render(<ExportDialog onClose={() => undefined} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Export' })))
    push({ ...job, status: 'failed', progress: 0.3, error: 'ffmpeg failed (1): disk full' })
    expect(screen.getByText(/disk full/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByRole('button', { name: 'Export' })).toBeTruthy()
  })

  it('does nothing when the save dialog is dismissed', async () => {
    mockApi.app.saveFile.mockResolvedValue(null)
    render(<ExportDialog onClose={() => undefined} />)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Export' })))
    expect(mockApi.render.start).not.toHaveBeenCalled()
  })
})
