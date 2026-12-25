import { create } from 'zustand'
import { newId } from '@shared/engine'
import type { ResolveProblem } from '@shared/ai/resolve'
import type {
  AiEvent,
  AiPresetId,
  AiProviderStatus,
  AiSettings,
  ApplyOpResult,
  ChatMessage,
  EditList,
  Project,
} from '@shared/schema'
import { api as bridge } from '../../lib/api'
import { useEditor } from '../../store/editor'
import { cleanError, runTurn, type TurnApi } from './runTurn'

export const PRESETS: { id: AiPresetId; label: string; hint: string }[] = [
  { id: 'tighten', label: 'Clean up speech', hint: 'Cut pauses, ums and stutters' },
  { id: 'retakes', label: 'Fix retakes', hint: 'Keep the best take of repeated lines' },
  { id: 'memeify', label: 'Add memes', hint: 'Cutaways from your library at punchlines' },
  { id: 'captions', label: 'Captions', hint: 'Word-by-word captions' },
  { id: 'punchy', label: 'Punch it up', hint: 'Zooms and flashes on strong words' },
]
export const presetLabel = (id: AiPresetId): string =>
  id === 'auto' ? 'Auto edit' : (PRESETS.find((p) => p.id === id)?.label ?? id)

/** What the review list needs for one assistant message that changed the project. */
export interface AppliedTurn {
  editList: EditList
  results: ApplyOpResult[]
  problems: ResolveProblem[]
  /** The project right after this turn; undo is offered only while it is still the current project. */
  after: Project
  undone?: boolean
}

interface AiChatState {
  busy: boolean
  requestId?: string
  status: string
  /** Characters the model has written so far (shown as progress, not as raw JSON). */
  written: number
  turns: Record<string, AppliedTurn>
  errors: Record<string, true>
  providers: AiProviderStatus[]
  settings?: AiSettings

  send(instruction: string, preset?: AiPresetId): Promise<void>
  cancel(): Promise<void>
  undo(messageId: string): void
  onEvent(e: AiEvent): void
  loadSettings(): Promise<void>
  saveSettings(patch: Partial<AiSettings> & { apiKey?: string }): Promise<void>
}

/** Tests replace this with a fake. */
export const aiChatDeps: { api: () => TurnApi } = { api: () => bridge }

const now = (): string => new Date().toISOString()

export const useAiChat = create<AiChatState>((set, get) => ({
  busy: false,
  status: '',
  written: 0,
  turns: {},
  errors: {},
  providers: [],

  async send(instruction, preset) {
    if (get().busy) return
    const text = instruction.trim()
    if (!text && !preset) return
    const editor = useEditor.getState()
    const history = editor.chat
    editor.pushChat({
      id: newId('msg'),
      role: 'user',
      text: preset ? `${presetLabel(preset)}${text ? `: ${text}` : ''}` : text,
      createdAt: now(),
    })
    const requestId = newId('job')
    set({ busy: true, requestId, status: 'Getting your footage ready…', written: 0 })
    const id = newId('msg')
    try {
      const outcome = await runTurn(
        {
          api: aiChatDeps.api(),
          getProject: () => useEditor.getState().project,
          commit: (next, label) => useEditor.getState().replace(next, label),
          patchQuietly: (update) => useEditor.setState((s) => ({ project: update(s.project), dirty: true })),
          onStatus: (status) => set({ status }),
        },
        { requestId, instruction: text, preset, history },
      )
      const applied = outcome.applied
      const anyOk = !!applied?.results.some((r) => r.ok)
      useEditor.getState().pushChat({
        id,
        role: 'assistant',
        text: outcome.response.message,
        createdAt: now(),
        ...(applied ? { editList: applied.editList, applied: anyOk } : {}),
      })
      if (applied) set((s) => ({ turns: { ...s.turns, [id]: applied } }))
    } catch (err) {
      const message = cleanError(err)
      useEditor
        .getState()
        .pushChat({ id, role: 'assistant', text: message || 'Something went wrong.', createdAt: now() })
      set((s) => ({ errors: { ...s.errors, [id]: true } }))
    } finally {
      set({ busy: false, requestId: undefined, status: '', written: 0 })
    }
  },

  async cancel() {
    const id = get().requestId
    if (!id) return
    set({ status: 'Stopping…' })
    await aiChatDeps.api().ai.cancel(id)
  },

  undo(messageId) {
    const turn = get().turns[messageId]
    const editor = useEditor.getState()
    if (!turn || turn.undone || editor.project !== turn.after) return
    editor.undo()
    set((s) => ({ turns: { ...s.turns, [messageId]: { ...turn, undone: true } } }))
    useEditor.setState((s) => ({
      chat: s.chat.map((m: ChatMessage) => (m.id === messageId ? { ...m, applied: false } : m)),
    }))
  },

  onEvent(e) {
    if (e.requestId !== get().requestId) return
    if (e.type === 'status') set({ status: e.text })
    else if (e.type === 'delta')
      set((s) => ({ written: s.written + e.text.length, status: 'Writing the edit…' }))
    else set({ status: e.error })
  },

  async loadSettings() {
    const api = aiChatDeps.api()
    const [settings, providers] = await Promise.all([api.ai.getSettings(), api.ai.providers()])
    set({ settings, providers })
  },

  async saveSettings(patch) {
    const api = aiChatDeps.api()
    const settings = await api.ai.setSettings(patch)
    set({ settings, providers: await api.ai.providers() })
  },
}))
