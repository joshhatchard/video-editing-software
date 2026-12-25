import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeMediaClip, fakeProject } from '@shared/engine/testing'
import type { AnalysisResult, CutSuggestion, MediaAsset, Project, Transcript } from '@shared/schema'
import { useEditor } from '../../store/editor'
import type { TurnApi } from './runTurn'
import { aiChatDeps, useAiChat } from './useAiChat'
import {
  pendingSuggestions,
  suggestionSpans,
  timelineTime,
  useSuggestedCuts,
  wordsInCut,
} from './useSuggestedCuts'

const transcript: Transcript = {
  mediaId: 'med_a',
  language: 'en',
  model: 't',
  createdAt: '',
  segments: [],
  words: [
    { text: 'so', start: 1, end: 1.2 },
    { text: 'um', start: 2, end: 2.3 },
    { text: 'today', start: 3, end: 3.4 },
  ],
}
const sug = (
  id: string,
  start: number,
  end: number,
  reason: CutSuggestion['reason'],
  confidence = 0.9,
  note?: string,
): CutSuggestion => ({
  id,
  mediaId: 'med_a',
  sourceStart: start,
  sourceEnd: end,
  reason,
  confidence,
  note,
})
const suggestions = [
  sug('s_dead', 0, 0.95, 'dead-air-start'),
  sug('s_um', 1.95, 2.35, 'filler', 0.95, '"um"'),
  sug('s_pause', 5, 6, 'silence', 0.5),
]

function api(over: Partial<{ suggestions: CutSuggestion[]; transcribe: () => Promise<Transcript> }> = {}) {
  return {
    transcribe: { run: vi.fn(over.transcribe ?? (async () => transcript)), cancel: vi.fn() },
    analysis: {
      run: vi.fn(async (a: MediaAsset): Promise<AnalysisResult> => ({
        mediaId: a.id,
        silences: [],
        retakes: [],
        createdAt: '',
        suggestions: over.suggestions ?? suggestions,
      })),
    },
  }
}

beforeEach(() => {
  useEditor.getState().load(fakeProject(), null)
  useSuggestedCuts.getState().clear()
  useAiChat.setState({ turns: {}, errors: {} })
})

describe('suggested cuts', () => {
  it('transcribes, finds cuts in timeline order and pre-ticks the confident ones', async () => {
    const a = api()
    aiChatDeps.api = () => a as unknown as TurnApi
    await useSuggestedCuts.getState().find()
    const s = useSuggestedCuts.getState()
    expect(a.transcribe.run).toHaveBeenCalledTimes(1)
    expect(a.analysis.run).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'med_a' }),
      expect.objectContaining({ mediaId: 'med_a' }),
    )
    expect(s.status).toBe('ready')
    expect(s.suggestions.map((x) => x.id)).toEqual(['s_dead', 's_um', 's_pause'])
    expect(s.accepted).toEqual({ s_dead: true, s_um: true, s_pause: false })
    expect(useEditor.getState().project.transcripts.med_a).toBeDefined()
  })

  it('applies only the accepted cuts as one undo step, logs them in the chat, and undoes in one click', async () => {
    aiChatDeps.api = () => api() as unknown as TurnApi
    const before = useEditor.getState().project
    await useSuggestedCuts.getState().find()
    useSuggestedCuts.getState().toggle('s_dead') // reject the dead air
    useSuggestedCuts.getState().apply()

    const after = useEditor.getState().project
    const main = after.tracks.find((t) => t.main)!
    expect(main.clips.reduce((n, c) => n + c.duration, 0)).toBeCloseTo(30 - 0.4, 5)
    const msg = useEditor.getState().chat.at(-1)!
    expect(msg.text).toBe('Applied 1 suggested cuts.')
    expect(msg.editList!.ops).toEqual([
      {
        op: 'cutSource',
        mediaId: 'med_a',
        sourceStart: 1.95,
        sourceEnd: 2.35,
        cause: 'filler',
        reason: '"um"',
      },
    ])
    const s = useSuggestedCuts.getState()
    expect(s.suggestions.map((x) => x.id)).toEqual(['s_dead', 's_pause']) // rejected ones stay, unticked
    expect(s.accepted).toEqual({ s_dead: false, s_pause: false })
    expect(useAiChat.getState().turns[s.lastAppliedId!]!.results[0]!.ok).toBe(true)

    useAiChat.getState().undo(s.lastAppliedId!)
    expect(useEditor.getState().project.tracks).toEqual(before.tracks)
  })

  it('ticks or unticks a whole kind at once', async () => {
    aiChatDeps.api = () => api() as unknown as TurnApi
    await useSuggestedCuts.getState().find()
    useSuggestedCuts.getState().setMany(['s_pause'], true)
    expect(useSuggestedCuts.getState().accepted.s_pause).toBe(true)
    useSuggestedCuts.getState().setMany(['s_dead', 's_um', 's_pause'], false)
    useSuggestedCuts.getState().apply()
    expect(useEditor.getState().chat).toHaveLength(0) // nothing chosen, nothing applied
  })

  it('explains when there is no footage on the timeline', async () => {
    const p: Project = { ...fakeProject(), tracks: fakeProject().tracks.map((t) => ({ ...t, clips: [] })) }
    useEditor.getState().load(p, null)
    aiChatDeps.api = () => api() as unknown as TurnApi
    await useSuggestedCuts.getState().find()
    expect(useSuggestedCuts.getState().error).toMatch(/footage on the timeline/)
    expect(useSuggestedCuts.getState().status).toBe('idle')
  })

  it('maps source time to where the cut sits on the timeline and shows the words it removes', () => {
    const p = fakeProject()
    p.transcripts.med_a = transcript
    expect(timelineTime(p, suggestions[1]!)).toBeCloseTo(1.95)
    expect(wordsInCut(p, suggestions[1]!)).toBe('um')
    expect(wordsInCut(p, suggestions[2]!)).toBe('')
    expect(timelineTime(p, { ...suggestions[1]!, mediaId: 'med_other' })).toBeUndefined()
  })
})

// Span cases adapted from WS2's cut review lane tests.
describe('suggestionSpans', () => {
  it('places suggestions where their footage sits after splits and reordering', () => {
    const p = fakeProject()
    p.tracks[0]!.clips = [
      fakeMediaClip({ id: 'x', start: 0, duration: 5, sourceIn: 10 }), // source 10..15
      fakeMediaClip({ id: 'y', start: 5, duration: 5, sourceIn: 0 }), // source 0..5
    ]
    const list = [sug('s1', 2, 3, 'silence'), sug('s2', 12, 16, 'filler'), sug('s3', 20, 21, 'stutter')]
    expect(suggestionSpans(p, list).map((s) => [s.suggestion.id, s.start, s.end])).toEqual([
      ['s2', 2, 5],
      ['s1', 7, 8],
    ])
    expect(pendingSuggestions(p, list).map((s) => s.id)).toEqual(['s2', 's1'])
  })

  it('accounts for speed and ignores other media', () => {
    const p = fakeProject()
    p.tracks[0]!.clips = [fakeMediaClip({ id: 'x', start: 1, duration: 5, sourceIn: 0, speed: 2 })]
    const spans = suggestionSpans(p, [
      sug('s1', 4, 6, 'silence'),
      { ...sug('s2', 4, 6, 'silence'), mediaId: 'other' },
    ])
    expect(spans.map((s) => [s.start, s.end])).toEqual([[3, 4]])
  })

  it('drops a suggestion from the tab once its footage was cut by hand', async () => {
    aiChatDeps.api = () => api() as unknown as TurnApi
    await useSuggestedCuts.getState().find()
    useEditor
      .getState()
      .apply([{ op: 'cutSource', mediaId: 'med_a', sourceStart: 1.9, sourceEnd: 2.4 }], 'manual cut')
    expect(
      pendingSuggestions(useEditor.getState().project, useSuggestedCuts.getState().suggestions).map(
        (s) => s.id,
      ),
    ).toEqual(['s_dead', 's_pause'])
    useSuggestedCuts.getState().apply() // s_um is ticked but gone, so only s_dead is cut
    expect(
      useEditor
        .getState()
        .chat.at(-1)!
        .editList!.ops.map((o) => (o.op === 'cutSource' ? o.sourceStart : -1)),
    ).toEqual([0])
  })
})
