import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createProject } from '@shared/engine'
import { fakeAsset, fakeProject } from '@shared/engine/testing'
import {
  AiSettings,
  type AiEditRequest,
  type AiEditResponse,
  type EditOp,
  type LibraryItem,
  type MediaAsset,
  type Project,
  type Transcript,
} from '@shared/schema'
import { useEditor } from '../../store/editor'
import { cleanError, footagePlacementOps, runTurn, type TurnApi, type TurnDeps } from './runTurn'
import { aiChatDeps, useAiChat } from './useAiChat'

const transcript = (mediaId: string): Transcript => ({
  mediaId,
  language: 'en',
  model: 'test',
  createdAt: '',
  segments: [],
  words: [
    { text: 'so', start: 0.2, end: 0.4 },
    { text: 'um', start: 0.9, end: 1.2 },
    { text: 'hello', start: 1.5, end: 1.9 },
  ],
})
const footage = (): MediaAsset => fakeAsset('med_f', 10)
const meme: LibraryItem = {
  id: 'lib_cat',
  path: '/clips/cat.mp4',
  name: 'Shocked cat',
  kind: 'video',
  role: 'meme',
  duration: 2,
  tags: ['shock'],
  description: 'cat stares at camera',
  addedAt: '',
  usageCount: 0,
}

/** A project with footage imported but not yet on the timeline (the "just pasted it" state). */
function freshProject(): Project {
  const p = createProject({ name: 'Reel', now: '2026-01-01T00:00:00.000Z' })
  p.brief = 'POV: your first client call'
  p.media.push(footage())
  return p
}

function fakeApi(reply: (req: AiEditRequest) => Partial<AiEditResponse>) {
  const api = {
    ai: {
      getSettings: vi.fn(async () => AiSettings.parse({ provider: 'mock' })),
      edit: vi.fn(async (req: AiEditRequest): Promise<AiEditResponse> => ({
        requestId: req.requestId,
        message: 'Done.',
        editList: null,
        provider: 'mock',
        ...reply(req),
      })),
      cancel: vi.fn(async () => {}),
      providers: vi.fn(async () => []),
      setSettings: vi.fn(),
    },
    transcribe: { run: vi.fn(async (a: MediaAsset) => transcript(a.id)), cancel: vi.fn() },
    analysis: {
      run: vi.fn(async (a: MediaAsset) => ({
        mediaId: a.id,
        silences: [],
        retakes: [],
        createdAt: '',
        suggestions: [
          {
            id: 's',
            mediaId: a.id,
            sourceStart: 0.85,
            sourceEnd: 1.25,
            reason: 'filler' as const,
            confidence: 0.9,
          },
        ],
      })),
    },
    library: {
      list: vi.fn(async () => [meme]),
      toAsset: vi.fn(async (id: string) => ({
        ...fakeAsset('med_cat', 2),
        role: 'meme' as const,
        libraryItemId: id,
      })),
    },
    tts: { speak: vi.fn(async () => ({ path: '/tmp/vo.aiff', duration: 1 })) },
    media: {
      import: vi.fn(async (paths: string[]) => [
        { ...fakeAsset('med_vo', 1), kind: 'audio' as const, path: paths[0]! },
      ]),
    },
  }
  return api
}

function harness(start: Project, api: ReturnType<typeof fakeApi>) {
  let project = start
  const commits: { project: Project; label: string }[] = []
  const statuses: string[] = []
  const deps: TurnDeps = {
    api: api as unknown as TurnApi,
    getProject: () => project,
    commit: (next, label) => {
      commits.push({ project: next, label })
      project = next
    },
    patchQuietly: (update) => (project = update(project)),
    onStatus: (s) => statuses.push(s),
  }
  return {
    deps,
    commits,
    statuses,
    get project() {
      return project
    },
  }
}

const autoOps: EditOp[] = [
  {
    op: 'cutSource',
    mediaId: 'med_f',
    sourceStart: 0.87,
    sourceEnd: 1.23,
    cause: 'filler',
    reason: 'Filler "um"',
  },
  {
    op: 'insertMedia',
    libraryItemId: 'lib_cat',
    start: 2,
    sourceIn: 0,
    duration: 1.2,
    placement: 'overlay',
    muteOriginal: false,
    reason: 'Reaction after the hook',
  },
  {
    op: 'addText',
    text: 'POV: your first client call',
    start: 0,
    duration: 9.6,
    role: 'headline',
    reason: 'Your caption as the headline',
  },
]

describe('runTurn', () => {
  it('auto edit: places footage, transcribes, analyses, asks the AI, resolves memes and applies one undo step', async () => {
    const api = fakeApi(() => ({
      editList: { summary: '1 cut, 1 meme, headline', ops: autoOps },
      sessionId: 'sess-7',
    }))
    const h = harness(freshProject(), api)
    const out = await runTurn(h.deps, { requestId: 'job_1', instruction: '', preset: 'auto', history: [] })

    expect(api.transcribe.run).toHaveBeenCalledTimes(1)
    expect(api.analysis.run).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'med_f' }),
      expect.objectContaining({ mediaId: 'med_f' }),
    )
    const req = api.ai.edit.mock.calls[0]![0]
    const sent = JSON.parse(req.projectJson) as Project
    expect(sent.tracks.find((t) => t.main)!.clips).toHaveLength(1) // footage was placed before asking
    expect(sent.transcripts.med_f).toBeDefined()
    expect(req.analysis?.[0]?.suggestions).toHaveLength(1)
    expect(req.library).toEqual([
      {
        id: 'lib_cat',
        name: 'Shocked cat',
        tags: ['shock'],
        description: 'cat stares at camera',
        duration: 2,
        role: 'meme',
      },
    ])
    expect(req.preset).toBe('auto')

    expect(h.commits.map((c) => c.label)).toEqual([
      'Put footage on the timeline',
      'AI: 1 cut, 1 meme, headline',
    ])
    expect(out.applied!.results.map((r) => r.ok)).toEqual([true, true, true])
    expect(out.applied!.editList.ops[1]).toMatchObject({ op: 'insertMedia', mediaId: 'med_cat' })
    const after = h.project
    expect(after.media.map((m) => m.id)).toEqual(['med_f', 'med_cat'])
    expect(after.aiSession).toEqual({ provider: 'mock', sessionId: 'sess-7' })
    expect(after.transcripts.med_f).toBeDefined()
    expect(out.applied!.after).toBe(after)
  })

  it('answers without touching the project when the AI makes no edit', async () => {
    const p = fakeProject()
    p.transcripts.med_a = transcript('med_a')
    const h = harness(
      p,
      fakeApi(() => ({ message: 'It is 30 seconds long.' })),
    )
    const out = await runTurn(h.deps, { requestId: 'j', instruction: 'how long is it?', history: [] })
    expect(out.applied).toBeNull()
    expect(h.commits).toHaveLength(0)
  })

  it('resumes the saved session for the same provider only', async () => {
    const p = fakeProject()
    p.transcripts.med_a = transcript('med_a')
    p.aiSession = { provider: 'mock', sessionId: 'old' }
    const api = fakeApi(() => ({}))
    await runTurn(harness(p, api).deps, { requestId: 'j', instruction: 'x', history: [] })
    expect(api.ai.edit.mock.calls[0]![0].sessionId).toBe('old')
    p.aiSession = { provider: 'codex', sessionId: 'old' }
    await runTurn(harness(p, api).deps, { requestId: 'j2', instruction: 'x', history: [] })
    expect(api.ai.edit.mock.calls[1]![0].sessionId).toBeUndefined()
  })

  it('keeps going when transcription or a library clip fails, and reports the skipped op', async () => {
    const api = fakeApi(() => ({ editList: { summary: 's', ops: autoOps } }))
    api.transcribe.run.mockRejectedValueOnce(new Error('model missing'))
    api.library.toAsset.mockRejectedValueOnce(new Error('Clip file is missing'))
    const h = harness(freshProject(), api)
    const out = await runTurn(h.deps, { requestId: 'j', instruction: '', preset: 'auto', history: [] })
    expect(h.statuses).toContain("Couldn't transcribe med_f.mp4; editing without words for it.")
    expect(out.applied!.problems).toEqual([{ index: 1, op: 'insertMedia', error: 'Clip file is missing' }])
    expect(out.applied!.editList.ops.map((o) => o.op)).toEqual(['cutSource', 'addText'])
  })

  it('asks for footage when there is none', async () => {
    const h = harness(
      createProject({ name: 'empty' }),
      fakeApi(() => ({})),
    )
    await expect(
      runTurn(h.deps, { requestId: 'j', instruction: '', preset: 'auto', history: [] }),
    ).rejects.toThrow(/Add your footage first/)
  })

  it('only places footage that is on no track yet', () => {
    expect(footagePlacementOps(fakeProject())).toEqual([])
    expect(footagePlacementOps(freshProject())).toEqual([
      expect.objectContaining({ op: 'insertMedia', mediaId: 'med_f', start: 0, placement: 'main' }),
    ])
  })

  it('strips Electron wrappers from errors', () => {
    expect(
      cleanError(
        new Error("Error invoking remote method 'ai:edit': AiUserError: Claude Code isn't signed in."),
      ),
    ).toBe("Claude Code isn't signed in.")
  })
})

describe('useAiChat', () => {
  beforeEach(() => {
    useEditor.getState().load(freshProject(), null)
    useAiChat.setState({ turns: {}, errors: {}, busy: false })
  })

  it('runs a preset, shows the reply with its review data, and undoes the whole turn in one click', async () => {
    const api = fakeApi(() => ({
      message: 'Cut a filler and added a meme.',
      editList: { summary: 's', ops: autoOps },
    }))
    aiChatDeps.api = () => api as unknown as TurnApi
    const before = useEditor.getState().project
    await useAiChat.getState().send('', 'auto')

    const chat = useEditor.getState().chat
    expect(chat.map((m) => [m.role, m.text])).toEqual([
      ['user', 'Auto edit'],
      ['assistant', 'Cut a filler and added a meme.'],
    ])
    const id = chat[1]!.id
    expect(chat[1]!.applied).toBe(true)
    expect(useAiChat.getState().turns[id]!.results.every((r) => r.ok)).toBe(true)
    expect(useEditor.getState().project.media).toHaveLength(2)

    useAiChat.getState().undo(id)
    const undone = useEditor.getState().project
    expect(undone.media).toHaveLength(1)
    // The footage placement was its own step before the AI ran, so it survives undoing the AI turn.
    expect(undone.tracks.find((t) => t.main)!.clips).toHaveLength(1)
    expect(undone.transcripts.med_f).toBeDefined() // the cached transcript stays
    expect(undone.brief).toBe(before.brief)
    expect(useAiChat.getState().turns[id]!.undone).toBe(true)
    expect(useEditor.getState().chat[1]!.applied).toBe(false)
  })

  it('does not undo a turn after later changes', async () => {
    aiChatDeps.api = () => fakeApi(() => ({ editList: { summary: 's', ops: autoOps } })) as unknown as TurnApi
    await useAiChat.getState().send('make it tight')
    const id = useEditor.getState().chat[1]!.id
    const main = useEditor.getState().project.tracks.find((t) => t.main)!
    const split = useEditor
      .getState()
      .apply([{ op: 'splitClip', clipId: main.clips.at(-1)!.id, at: 5 }], 'Split')
    expect(split.changed).toBe(true)
    const now = useEditor.getState().project
    useAiChat.getState().undo(id)
    expect(useEditor.getState().project).toBe(now)
    expect(useAiChat.getState().turns[id]!.undone).toBeUndefined()
  })

  it('shows errors as a chat message', async () => {
    const api = fakeApi(() => ({}))
    api.ai.edit.mockRejectedValueOnce(
      new Error("Error invoking remote method 'ai:edit': AiUserError: Codex isn't signed in."),
    )
    aiChatDeps.api = () => api as unknown as TurnApi
    await useAiChat.getState().send('hi')
    const last = useEditor.getState().chat.at(-1)!
    expect(last.text).toBe("Codex isn't signed in.")
    expect(useAiChat.getState().errors[last.id]).toBe(true)
    expect(useAiChat.getState().busy).toBe(false)
  })
})

describe('runTurn never loses the footage', () => {
  const mainClips = (p: Project) => p.tracks.find((t) => t.main)!.clips

  it('keeps imported footage on the timeline when the AI fails', async () => {
    const api = fakeApi(() => ({}))
    api.ai.edit.mockRejectedValueOnce(new Error("Claude Code isn't installed."))
    const h = harness(freshProject(), api)
    await expect(
      runTurn(h.deps, { requestId: 'j', instruction: '', preset: 'auto', history: [] }),
    ).rejects.toThrow(/isn't installed/)
    expect(h.project.media.map((m) => m.id)).toEqual(['med_f'])
    expect(mainClips(h.project)).toHaveLength(1)
  })

  it('keeps imported footage on the timeline when the AI makes no edit', async () => {
    const h = harness(
      freshProject(),
      fakeApi(() => ({ editList: null, message: 'Looks good.' })),
    )
    await runTurn(h.deps, { requestId: 'j', instruction: '', preset: 'auto', history: [] })
    expect(mainClips(h.project)).toHaveLength(1)
  })

  it('applies ops that name the clip ids the AI was shown', async () => {
    let shownClip = ''
    const api = fakeApi((req) => {
      shownClip = (JSON.parse(req.projectJson) as Project).tracks.find((t) => t.main)!.clips[0]!.id
      return { editList: { summary: 'split', ops: [{ op: 'splitClip', clipId: shownClip, at: 4 }] } }
    })
    const h = harness(freshProject(), api)
    const out = await runTurn(h.deps, { requestId: 'j', instruction: 'split at 4s', history: [] })
    expect(out.applied!.results).toEqual([expect.objectContaining({ ok: true })])
    expect(mainClips(h.project).map((c) => c.id)[0]).toBe(shownClip)
    expect(mainClips(h.project)).toHaveLength(2)
  })

  it('refuses an AI edit that would cut all the footage, and says so', async () => {
    const api = fakeApi(() => ({
      editList: {
        summary: 'cut everything',
        ops: [{ op: 'cutSource', mediaId: 'med_f', sourceStart: 0, sourceEnd: 10 }],
      },
    }))
    const h = harness(freshProject(), api)
    await expect(
      runTurn(h.deps, { requestId: 'j', instruction: '', preset: 'auto', history: [] }),
    ).rejects.toThrow(/removed all of your footage/)
    expect(mainClips(h.project)).toHaveLength(1)
    expect(mainClips(h.project)[0]!.duration).toBe(10)
  })

  it('refuses an AI edit that would cut nearly all the footage', async () => {
    const api = fakeApi(() => ({
      editList: {
        summary: 'tight',
        ops: [{ op: 'cutSource', mediaId: 'med_f', sourceStart: 0.5, sourceEnd: 9.8 }],
      },
    }))
    const h = harness(freshProject(), api)
    await expect(
      runTurn(h.deps, { requestId: 'j', instruction: '', preset: 'auto', history: [] }),
    ).rejects.toThrow(/would have cut 93% of your footage/)
    expect(mainClips(h.project)[0]!.duration).toBe(10)
  })
})
