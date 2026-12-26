// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createProject } from '@shared/engine'
import { fakeAsset } from '@shared/engine/testing'
import { AiSettings, type AiEditRequest, type AiEvent, type AiProviderStatus } from '@shared/schema'
import { useEditor } from '../../store/editor'

const api = vi.hoisted(() => ({
  ai: {
    getSettings: vi.fn(),
    setSettings: vi.fn(),
    providers: vi.fn(),
    edit: vi.fn(),
    cancel: vi.fn(),
  },
  transcribe: { run: vi.fn(), cancel: vi.fn() },
  analysis: { run: vi.fn() },
  library: { list: vi.fn(async () => []), toAsset: vi.fn() },
  tts: { speak: vi.fn() },
  media: { import: vi.fn() },
  on: { aiEvent: vi.fn((_cb: (e: AiEvent) => void) => () => {}) },
}))
vi.mock('../../lib/api', () => ({ api }))

const { AiChat } = await import('./AiChat')
const { useAiChat } = await import('./useAiChat')

const providers: AiProviderStatus[] = [
  { id: 'claude-code', label: 'Claude Code', available: true, version: '2.1.358' },
  { id: 'codex', label: 'Codex', available: false, detail: "Codex isn't installed." },
  {
    id: 'anthropic-api',
    label: 'Anthropic API key',
    available: false,
    detail: 'Add an API key in AI settings to use this.',
  },
  { id: 'mock', label: 'Mock (offline)', available: true },
]

beforeEach(() => {
  vi.clearAllMocks()
  const p = createProject({ name: 'Reel' })
  p.media.push(fakeAsset('med_f', 10))
  useEditor.getState().load(p, null)
  useAiChat.setState({ turns: {}, errors: {}, busy: false, settings: undefined, providers: [] })
  api.ai.getSettings.mockResolvedValue(AiSettings.parse({ provider: 'claude-code' }))
  api.ai.providers.mockResolvedValue(providers)
  api.transcribe.run.mockImplementation(async (a: { id: string }) => ({
    mediaId: a.id,
    language: 'en',
    model: 't',
    createdAt: '',
    segments: [],
    words: [{ text: 'hi', start: 0.2, end: 0.5 }],
  }))
  api.analysis.run.mockImplementation(async (a: { id: string }) => ({
    mediaId: a.id,
    silences: [],
    retakes: [],
    suggestions: [],
    createdAt: '',
  }))
  api.ai.edit.mockImplementation(async (req: AiEditRequest) => ({
    requestId: req.requestId,
    provider: 'claude-code',
    message: 'Trimmed the start.',
    editList: {
      summary: '1 cut',
      ops: [
        {
          op: 'cutSource',
          mediaId: 'med_f',
          sourceStart: 0,
          sourceEnd: 0.18,
          cause: 'dead-air-start',
          reason: 'Start on the first word',
        },
      ],
    },
  }))
})
afterEach(cleanup)

describe('AiChat', () => {
  it('shows which AI is in use and its settings', async () => {
    render(<AiChat />)
    await screen.findByText('Claude Code')
    fireEvent.click(screen.getByLabelText('AI settings'))
    expect(screen.getByTestId('ai-settings')).toBeTruthy()
    expect(screen.getByText("Codex isn't installed.")).toBeTruthy()
    expect(screen.getByText('2.1.358')).toBeTruthy()
  })

  it('auto edit: runs the turn, lists each change with its reason, and undoes it', async () => {
    render(<AiChat />)
    fireEvent.change(screen.getByPlaceholderText('Your caption (the headline on top)'), {
      target: { value: 'POV: Monday' },
    })
    expect(useEditor.getState().project.brief).toBe('POV: Monday')

    fireEvent.click(screen.getByRole('button', { name: /Auto edit/ }))
    await screen.findByText('Trimmed the start.')
    expect(api.ai.edit).toHaveBeenCalledWith(expect.objectContaining({ preset: 'auto' }))
    expect(JSON.parse(api.ai.edit.mock.calls[0]![0].projectJson).brief).toBe('POV: Monday')
    expect(screen.getByText('Start on the first word')).toBeTruthy()
    expect(screen.getByText(/Cut 0:00\.0–0:00\.2 of med_f\.mp4 \(dead air start\)/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    await waitFor(() => expect(screen.getByText('Undone')).toBeTruthy())
    // Undo takes back the AI's edit; the footage it put on the timeline first stays (its own undo step).
    const main = useEditor.getState().project.tracks.find((t) => t.main)!
    expect(main.clips).toHaveLength(1)
    expect(main.clips[0]).toMatchObject({ start: 0, sourceIn: 0, duration: 10 })
  })

  it('sends a chat message with Enter and shows errors in plain words', async () => {
    api.ai.edit.mockRejectedValueOnce(
      new Error("Error invoking remote method 'ai:edit': AiUserError: Claude Code isn't signed in."),
    )
    render(<AiChat />)
    const box = screen.getByPlaceholderText('Tell the AI what to change…')
    fireEvent.change(box, { target: { value: 'make it punchier' } })
    fireEvent.keyDown(box, { key: 'Enter' })
    await screen.findByText("Claude Code isn't signed in.")
    expect(screen.getByText('make it punchier')).toBeTruthy()
  })
})

describe('Suggested cuts tab', () => {
  it('finds cuts, lets the user reject one, and applies the rest', async () => {
    const p = createProject({ name: 'Reel' })
    useEditor.getState().load(p, null)
    // Put footage on the timeline through the engine so the tab has something to analyse.
    useEditor.getState().replace({ ...p, media: [fakeAsset('med_f', 10)] }, 'import')
    useEditor.getState().apply(
      [
        {
          op: 'insertMedia',
          mediaId: 'med_f',
          start: 0,
          sourceIn: 0,
          placement: 'main',
          muteOriginal: false,
        },
      ],
      'place',
    )
    api.analysis.run.mockImplementation(async (a: { id: string }) => ({
      mediaId: a.id,
      silences: [],
      retakes: [],
      createdAt: '',
      suggestions: [
        {
          id: 'c1',
          mediaId: a.id,
          sourceStart: 0,
          sourceEnd: 0.5,
          reason: 'dead-air-start',
          confidence: 0.9,
        },
        {
          id: 'c2',
          mediaId: a.id,
          sourceStart: 3,
          sourceEnd: 3.4,
          reason: 'filler',
          confidence: 0.9,
          note: '"um" before the joke',
        },
      ],
    }))
    const { useSuggestedCuts } = await import('./useSuggestedCuts')
    useSuggestedCuts.getState().clear()

    render(<AiChat />)
    fireEvent.click(screen.getByRole('tab', { name: 'Suggested cuts' }))
    fireEvent.click(screen.getByRole('button', { name: /Find cuts/ }))
    await screen.findByText('"um" before the joke')
    expect(screen.getByRole('tab', { name: 'Suggested cuts · 2' })).toBeTruthy()

    fireEvent.click(screen.getByLabelText(/Cut Dead air at the start/))
    fireEvent.click(screen.getByRole('button', { name: /Cut 1 \(0\.4s\)/ }))
    await screen.findByText(/1 suggested cut, 0\.4s shorter/)
    const main = useEditor.getState().project.tracks.find((t) => t.main)!
    expect(main.clips.reduce((n, c) => n + c.duration, 0)).toBeCloseTo(9.6, 5)
  })
})
