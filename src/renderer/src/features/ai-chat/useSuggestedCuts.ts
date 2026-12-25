import { create } from 'zustand'
import { suggestionsToEditOps } from '@shared/analysis/analyze'
import { mainTrack, newId, sourceOut, sourceToTimeline } from '@shared/engine'
import type { CutReason, CutSuggestion, Project } from '@shared/schema'
import { useEditor } from '../../store/editor'
import { cleanError, spokenFootage, transcribeMissing } from './runTurn'
import { aiChatDeps, useAiChat, type AppliedTurn } from './useAiChat'

export const REASON_LABEL: Record<CutReason, string> = {
  silence: 'Pause',
  filler: 'Filler word',
  stutter: 'Stutter',
  retake: 'Retake',
  mistake: 'Mistake',
  'off-topic': 'Off topic',
  'dead-air-start': 'Dead air at the start',
  'dead-air-end': 'Dead air at the end',
}

/** Suggestions at or above this confidence start ticked. The rest wait for the user. */
export const AUTO_ACCEPT = 0.6

interface SuggestedCutsState {
  status: 'idle' | 'loading' | 'ready'
  progress: string
  error: string
  suggestions: CutSuggestion[]
  accepted: Record<string, boolean>
  /** The project the suggestions were found on; if it changes, they may be out of date. */
  basedOn?: Project
  /** Chat message id of the last applied batch, for its review list and undo. */
  lastAppliedId?: string

  find(): Promise<void>
  toggle(id: string): void
  setMany(ids: string[], value: boolean): void
  apply(): void
  clear(): void
}

export const useSuggestedCuts = create<SuggestedCutsState>((set, get) => ({
  status: 'idle',
  progress: '',
  error: '',
  suggestions: [],
  accepted: {},

  async find() {
    if (get().status === 'loading') return
    set({ status: 'loading', error: '', progress: 'Getting your footage ready…' })
    const api = aiChatDeps.api()
    try {
      await transcribeMissing({
        api,
        getProject: () => useEditor.getState().project,
        patchQuietly: (update) => useEditor.setState((s) => ({ project: update(s.project), dirty: true })),
        onStatus: (progress) => set({ progress }),
      })
      const project = useEditor.getState().project
      const onMain = new Set(
        mainTrack(project)?.clips.flatMap((c) => (c.type === 'media' ? [c.mediaId] : [])) ?? [],
      )
      const footage = spokenFootage(project).filter((m) => onMain.has(m.id))
      if (footage.length === 0) throw new Error('Put your footage on the timeline first, then look for cuts.')
      const found: CutSuggestion[] = []
      for (const asset of footage) {
        set({ progress: `Finding pauses and mistakes in ${asset.name}…` })
        const result = await api.analysis.run(asset, project.transcripts[asset.id] ?? null)
        found.push(...result.suggestions)
      }
      const visible = found
        .filter((s) => timelineTime(project, s) !== undefined)
        .sort((a, b) => (timelineTime(project, a) ?? 0) - (timelineTime(project, b) ?? 0))
      set({
        status: 'ready',
        progress: '',
        suggestions: visible,
        accepted: Object.fromEntries(visible.map((s) => [s.id, s.confidence >= AUTO_ACCEPT])),
        basedOn: useEditor.getState().project,
      })
    } catch (err) {
      set({ status: get().suggestions.length ? 'ready' : 'idle', progress: '', error: cleanError(err) })
    }
  },

  toggle(id) {
    set((s) => ({ accepted: { ...s.accepted, [id]: !s.accepted[id] } }))
  },

  setMany(ids, value) {
    set((s) => ({ accepted: { ...s.accepted, ...Object.fromEntries(ids.map((id) => [id, value])) } }))
  },

  apply() {
    const { suggestions, accepted } = get()
    const chosen = suggestions.filter((s) => accepted[s.id])
    if (chosen.length === 0) return
    const seconds = chosen.reduce((n, s) => n + (s.sourceEnd - s.sourceStart), 0)
    const editList = {
      summary: `${chosen.length} suggested cut${chosen.length === 1 ? '' : 's'}, ${seconds.toFixed(1)}s shorter`,
      ops: suggestionsToEditOps(chosen),
    }
    const editor = useEditor.getState()
    const result = editor.apply(editList, `Suggested cuts (${chosen.length})`)
    const turn: AppliedTurn = {
      editList,
      results: result.results,
      problems: [],
      after: useEditor.getState().project,
    }
    const id = newId('msg')
    const ok = result.results.filter((r) => r.ok).length
    editor.pushChat({
      id,
      role: 'assistant',
      text:
        ok === chosen.length
          ? `Applied ${ok} suggested cuts.`
          : `Applied ${ok} of ${chosen.length} suggested cuts.`,
      createdAt: new Date().toISOString(),
      editList,
      applied: ok > 0,
    })
    useAiChat.setState((s) => ({ turns: { ...s.turns, [id]: turn } }))
    // What was applied is gone from the footage; what was rejected stays listed but unticked.
    const left = suggestions.filter((s) => !accepted[s.id])
    set({
      suggestions: left,
      accepted: Object.fromEntries(left.map((s) => [s.id, false])),
      lastAppliedId: id,
      basedOn: useEditor.getState().project,
    })
  },

  clear() {
    set({
      status: 'idle',
      suggestions: [],
      accepted: {},
      basedOn: undefined,
      error: '',
      lastAppliedId: undefined,
    })
  },
}))

/** Where a suggestion sits on the timeline now (start of the cut), or undefined if that footage isn't on the main track. */
export function timelineTime(p: Project, s: CutSuggestion): number | undefined {
  for (const c of mainTrack(p)?.clips ?? []) {
    if (c.type !== 'media' || c.mediaId !== s.mediaId) continue
    if (s.sourceEnd > c.sourceIn && s.sourceStart < sourceOut(c)) {
      return sourceToTimeline(c, Math.max(s.sourceStart, c.sourceIn))
    }
  }
  return undefined
}

/** The words a cut would remove, for the row ("um", "so so"). Empty for pure pauses. */
export function wordsInCut(p: Project, s: CutSuggestion): string {
  const words = p.transcripts[s.mediaId]?.words ?? []
  return words
    .filter((w) => w.start >= s.sourceStart - 0.01 && w.end <= s.sourceEnd + 0.01)
    .map((w) => w.text)
    .join(' ')
}
