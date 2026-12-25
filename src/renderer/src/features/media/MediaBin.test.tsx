// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAsset, fakeProject } from '@shared/engine/testing'
import type { EditOp, LibraryItem, TtsVoice } from '@shared/schema'
import { useEditor, type EditorState } from '../../store/editor'

const api = vi.hoisted(() => ({
  app: { openFiles: vi.fn() },
  files: { pathFor: vi.fn((f: File) => `/desktop/${f.name}`) },
  media: { import: vi.fn(), url: vi.fn(async (p: string) => `media://${p}`) },
  library: {
    list: vi.fn(),
    add: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    toAsset: vi.fn(),
    autoTag: vi.fn(),
  },
  tts: { voices: vi.fn(async (): Promise<TtsVoice[]> => []), speak: vi.fn() },
}))
vi.mock('../../lib/api', () => ({ api }))

const { MediaBin } = await import('./MediaBin')
const { filterItems } = await import('./LibraryPanel')
const { voiceoverAsset } = await import('./AudioPanel')

const libItem = (over: Partial<LibraryItem> & Pick<LibraryItem, 'id' | 'name'>): LibraryItem => ({
  path: `/clips/${over.id}.mp4`,
  kind: 'video',
  role: 'meme',
  duration: 2,
  tags: [],
  description: '',
  addedAt: '2026-01-01T00:00:00.000Z',
  usageCount: 0,
  ...over,
})

const realApply = useEditor.getState().apply
/** Records edits instead of applying them, so these tests don't depend on which engine ops exist yet. */
function recordApply(ok = true) {
  const calls: EditOp[][] = []
  const apply: EditorState['apply'] = (list) => {
    const ops = Array.isArray(list) ? list : list.ops
    calls.push(ops)
    const project = useEditor.getState().project
    return {
      project,
      changed: ok,
      results: ops.map((o, index) => ({
        index,
        op: o.op,
        ok,
        ...(ok ? {} : { error: `'${o.op}' failed` }),
      })),
    }
  }
  useEditor.setState({ apply })
  return calls
}

beforeEach(() => {
  vi.clearAllMocks()
  useEditor.setState({ apply: realApply })
  useEditor.getState().load(fakeProject(), null)
  api.library.list.mockResolvedValue([])
})
afterEach(cleanup)

describe('Media tab', () => {
  it('lists project media by role', () => {
    render(<MediaBin />)
    expect(screen.getByRole('heading', { name: 'Footage' })).toBeTruthy()
    expect(screen.getByText('med_a.mp4')).toBeTruthy()
    expect(screen.getByText(/in edit/)).toBeTruthy()
  })

  it('imports music through the picker as one undo step', async () => {
    api.app.openFiles.mockResolvedValue(['/music/song.mp3'])
    api.media.import.mockResolvedValue([
      {
        ...fakeAsset('med_song', 60),
        kind: 'audio',
        role: 'music',
        path: '/music/song.mp3',
        name: 'song.mp3',
      },
    ])
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('button', { name: /^Music$/ }))
    await screen.findByText('song.mp3')
    expect(api.app.openFiles).toHaveBeenCalledWith(
      expect.objectContaining({ filters: [expect.objectContaining({ name: 'Audio' })] }),
    )
    expect(api.media.import).toHaveBeenCalledWith(['/music/song.mp3'], 'music')
    expect(useEditor.getState().project.media).toHaveLength(2)
    act(() => useEditor.getState().undo())
    expect(useEditor.getState().project.media).toHaveLength(1)
  })

  it('shows import errors', async () => {
    api.app.openFiles.mockResolvedValue(['/x.mp4'])
    api.media.import.mockRejectedValue(
      new Error("Error invoking remote method 'media:import': Error: Importing media is not built yet (WS4)"),
    )
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('button', { name: /^Footage$/ }))
    expect((await screen.findByRole('alert')).textContent).toBe('Importing media is not built yet (WS4)')
  })

  it('imports files dropped from the desktop, sorted by kind', async () => {
    api.media.import.mockImplementation(async (paths: string[], role: string) =>
      paths.map((p, i) => ({
        ...fakeAsset(`med_drop${role}${i}`),
        role,
        path: p,
        name: p.split('/').pop()!,
      })),
    )
    render(<MediaBin />)
    const files = [new File(['x'], 'clip.mov'), new File(['x'], 'song.mp3'), new File(['x'], 'notes.txt')]
    fireEvent.drop(screen.getByTestId('project-media'), { dataTransfer: { files, types: ['Files'] } })
    await screen.findByText('song.mp3')
    expect(api.media.import).toHaveBeenCalledWith(['/desktop/clip.mov'], 'footage')
    expect(api.media.import).toHaveBeenCalledWith(['/desktop/song.mp3'], 'music')
    expect(api.media.import).toHaveBeenCalledTimes(2)
  })

  it('removes an unused asset but not one on the timeline', async () => {
    const p = fakeProject()
    p.media.push({ ...fakeAsset('med_spare'), name: 'spare.mp4', path: '/spare.mp4' })
    useEditor.getState().load(p, null)
    render(<MediaBin />)
    expect(screen.queryByRole('button', { name: 'Remove med_a.mp4' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Remove spare.mp4' }))
    expect(useEditor.getState().project.media.map((m) => m.id)).toEqual(['med_a'])
  })

  it('places a clip at the playhead', () => {
    const calls = recordApply()
    useEditor.getState().setTime(4)
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('button', { name: 'Add med_a.mp4 at playhead' }))
    expect(calls[0]).toEqual([
      expect.objectContaining({ op: 'insertMedia', mediaId: 'med_a', start: 4, placement: 'main' }),
    ])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('says so when the engine refuses an edit', () => {
    recordApply(false)
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('button', { name: 'Add med_a.mp4 at playhead' }))
    expect(screen.getByRole('alert').textContent).toBe("'insertMedia' failed")
  })
})

describe('Memes tab', () => {
  const items = [
    libItem({
      id: 'lib_cat',
      name: 'shocked cat',
      tags: ['shock', 'reaction'],
      description: 'cat looks shocked',
    }),
    libItem({ id: 'lib_clap', name: 'slow clap', tags: ['reaction'] }),
  ]

  it('lists, searches and filters by tag, with the copyright note', async () => {
    api.library.list.mockResolvedValue(items)
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Memes' }))
    await screen.findByText('shocked cat')
    expect(screen.getByText(/never downloads/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Search your clips'), { target: { value: 'clap' } })
    expect(screen.queryByText('shocked cat')).toBeNull()
    fireEvent.change(screen.getByLabelText('Search your clips'), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'shock' }))
    expect(screen.queryByText('slow clap')).toBeNull()
  })

  it('adds clips from the picker and opens the editor for a single clip', async () => {
    const added = libItem({ id: 'lib_new', name: 'new clip' })
    api.library.list.mockResolvedValueOnce([]).mockResolvedValue([added])
    api.app.openFiles.mockResolvedValue(['/clips/new clip.mp4'])
    api.library.add.mockResolvedValue([added])
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Memes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }))
    await screen.findByLabelText('Editing new clip')
    expect(api.library.add).toHaveBeenCalledWith(['/clips/new clip.mp4'], { role: 'meme', tags: [] })
  })

  it('saves tags and description', async () => {
    api.library.list.mockResolvedValue(items)
    api.library.update.mockImplementation(async (id: string, patch: Partial<LibraryItem>) => ({
      ...items[0]!,
      ...patch,
      id,
    }))
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Memes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Edit shocked cat' }))
    fireEvent.change(screen.getByLabelText('Tags'), { target: { value: 'Shock, Funny' } })
    fireEvent.change(screen.getByLabelText('Description'), { target: { value: 'wide eyes' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.library.update).toHaveBeenCalledWith('lib_cat', {
        name: 'shocked cat',
        tags: ['shock', 'funny'],
        description: 'wide eyes',
        role: 'meme',
      }),
    )
    await screen.findByText(/#shock #funny/)
  })

  it('turns a library clip into project media and asks the engine to place it', async () => {
    const calls = recordApply()
    api.library.list.mockResolvedValue(items)
    api.library.toAsset.mockResolvedValue({
      ...fakeAsset('med_cat', 2),
      role: 'meme',
      path: '/clips/lib_cat.mp4',
      name: 'shocked cat',
      libraryItemId: 'lib_cat',
    })
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Memes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Add shocked cat at playhead' }))
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(useEditor.getState().project.media.some((m) => m.libraryItemId === 'lib_cat')).toBe(true)
    expect(calls[0]).toEqual([
      expect.objectContaining({ op: 'insertMedia', mediaId: 'med_cat', placement: 'overlay' }),
    ])
  })

  it('removes a clip from the library', async () => {
    api.library.list.mockResolvedValue(items)
    api.library.remove.mockResolvedValue(undefined)
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Memes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove slow clap from library' }))
    await waitFor(() => expect(screen.queryByText('slow clap')).toBeNull())
    expect(api.library.remove).toHaveBeenCalledWith('lib_clap')
  })

  it('filterItems needs every word', () => {
    expect(filterItems(items, 'cat shocked', null).map((i) => i.id)).toEqual(['lib_cat'])
    expect(filterItems(items, '', 'reaction')).toHaveLength(2)
  })
})

describe('Audio tab', () => {
  it('lists voices and adds a voiceover line as project media', async () => {
    const calls = recordApply()
    api.tts.voices.mockResolvedValue([
      { id: 'Daniel', name: 'Daniel', language: 'en-GB', engine: 'macos-say' },
    ])
    api.tts.speak.mockResolvedValue({ path: '/cache/tts/1.wav', duration: 1.8 })
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Audio' }))
    await screen.findByRole('option', { name: 'Daniel (en-GB)' })
    fireEvent.change(screen.getByLabelText('Voiceover text'), { target: { value: 'Wait for it' } })
    fireEvent.change(screen.getByLabelText('Voice'), { target: { value: 'Daniel' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add voiceover at playhead' }))
    await waitFor(() =>
      expect(api.tts.speak).toHaveBeenCalledWith({ text: 'Wait for it', voiceId: 'Daniel' }),
    )
    await waitFor(() =>
      expect(useEditor.getState().project.media.find((m) => m.role === 'voiceover')).toMatchObject({
        path: '/cache/tts/1.wav',
        duration: 1.8,
        name: 'Voice: Wait for it',
      }),
    )
    await waitFor(() =>
      expect(calls[0]).toEqual([expect.objectContaining({ op: 'insertMedia', placement: 'audio' })]),
    )
    expect((screen.getByLabelText('Voiceover text') as HTMLTextAreaElement).value).toBe('')
  })

  it('shows the music rights note when there is no music', () => {
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Audio' }))
    expect(screen.getByText(/rights to/)).toBeTruthy()
  })

  it('names long voiceover lines briefly', () => {
    const a = voiceoverAsset(
      { path: '/x.wav', duration: 2 },
      'this is a very long line that keeps going and going',
    )
    expect(a.name.length).toBeLessThanOrEqual(40)
    expect(a).toMatchObject({ kind: 'audio', role: 'voiceover', hasAudio: true })
  })
})

describe('AI tagging', () => {
  const bare = libItem({ id: 'lib_bare', name: 'guy staring' })
  const done = libItem({ id: 'lib_done', name: 'cat', tags: ['shock'], description: 'cat looks shocked' })

  it('tags all untagged clips in one go', async () => {
    api.library.list.mockResolvedValue([bare, done])
    api.library.autoTag = vi.fn(async () => [
      { ...bare, tags: ['awkward', 'stare'], description: 'Guy stares.' },
    ])
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Memes' }))
    fireEvent.click(await screen.findByRole('button', { name: /Tag 1 untagged with AI/ }))
    await screen.findByText(/#awkward #stare/)
    expect(api.library.autoTag).toHaveBeenCalledWith(['lib_bare'])
    expect(screen.queryByRole('button', { name: /untagged with AI/ })).toBeNull()
  })

  it('tags one clip and says when it could not', async () => {
    api.library.list.mockResolvedValue([done])
    api.library.autoTag.mockResolvedValue([])
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Memes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Tag cat with AI' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/Couldn't tag/)
  })
})

describe('Music library', () => {
  const song = libItem({
    id: 'lib_song',
    name: 'sunny day',
    kind: 'audio',
    role: 'music',
    duration: 95,
    tags: ['124 bpm', 'upbeat', 'energetic', 'happy'],
  })
  const slow = libItem({
    id: 'lib_slow',
    name: 'rainy',
    kind: 'audio',
    role: 'music',
    duration: 120,
    tags: ['80 bpm', 'slow', 'sad'],
  })

  it('lists music with tempo and mood, and filters by tag', async () => {
    api.library.list.mockImplementation(async (q?: { role?: string }) =>
      q?.role === 'music' ? [song, slow] : [],
    )
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Audio' }))
    await screen.findByText('sunny day')
    expect(screen.getByText(/124 bpm · upbeat · happy/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'slow' }))
    expect(screen.queryByText('sunny day')).toBeNull()
    expect(screen.getByText('rainy')).toBeTruthy()
  })

  it('adds a mood with one tap', async () => {
    api.library.list.mockImplementation(async (q?: { role?: string }) => (q?.role === 'music' ? [song] : []))
    api.library.update.mockImplementation(async (_id: string, patch: Partial<LibraryItem>) => ({
      ...song,
      ...patch,
    }))
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Audio' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Tag sunny day' }))
    fireEvent.click(screen.getByRole('button', { name: 'chill' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(api.library.update).toHaveBeenCalledWith('lib_song', { tags: [...song.tags, 'chill'] }),
    )
  })

  it('puts a library track under the edit', async () => {
    const calls = recordApply()
    api.library.list.mockImplementation(async (q?: { role?: string }) => (q?.role === 'music' ? [song] : []))
    api.library.toAsset.mockResolvedValue({
      ...fakeAsset('med_song', 95),
      kind: 'audio',
      role: 'music',
      path: '/clips/lib_song.mp4',
      name: 'sunny day',
      libraryItemId: 'lib_song',
    })
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Audio' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Add sunny day under the edit' }))
    await waitFor(() =>
      expect(calls[0]).toEqual([expect.objectContaining({ op: 'addMusic', mediaId: 'med_song' })]),
    )
  })

  it('lets a library track be dragged', async () => {
    api.library.list.mockImplementation(async (q?: { role?: string }) => (q?.role === 'music' ? [song] : []))
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Audio' }))
    const row = (await screen.findByText('sunny day')).closest('li')!
    const data = new Map<string, string>()
    fireEvent.dragStart(row, {
      dataTransfer: { setData: (t: string, v: string) => data.set(t, v), effectAllowed: 'none', types: [] },
    })
    expect(JSON.parse(data.get('application/x-cutroom-media')!)).toMatchObject({
      source: 'library',
      libraryItemId: 'lib_song',
    })
  })
})

describe('dragging from the bin', () => {
  it('puts a project file on the drag', () => {
    render(<MediaBin />)
    const row = screen.getByText('med_a.mp4').closest('li')!
    const data = new Map<string, string>()
    fireEvent.dragStart(row, {
      dataTransfer: { setData: (t: string, v: string) => data.set(t, v), effectAllowed: 'none', types: [] },
    })
    expect(JSON.parse(data.get('application/x-cutroom-media')!)).toEqual({
      source: 'project',
      mediaId: 'med_a',
      name: 'med_a.mp4',
    })
  })

  it('puts a library clip on the drag', async () => {
    api.library.list.mockResolvedValue([libItem({ id: 'lib_cat', name: 'shocked cat' })])
    render(<MediaBin />)
    fireEvent.click(screen.getByRole('tab', { name: 'Memes' }))
    const row = (await screen.findByText('shocked cat')).closest('li')!
    const data = new Map<string, string>()
    fireEvent.dragStart(row, {
      dataTransfer: { setData: (t: string, v: string) => data.set(t, v), effectAllowed: 'none', types: [] },
    })
    expect(JSON.parse(data.get('application/x-cutroom-media')!)).toMatchObject({
      source: 'library',
      libraryItemId: 'lib_cat',
    })
  })
})
