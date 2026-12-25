import { create } from 'zustand'
import { applyEditList, createProject, History, refreshCaptions, type ApplyResult } from '@shared/engine'
import type { ChatMessage, EditList, EditOp, Project } from '@shared/schema'

/**
 * The single editor store. Every change to the project goes through `apply` (an edit list), so the
 * AI and the UI share one code path and one undo stack. Owned by the shell; features add slices via selectors.
 */
export interface EditorState {
  project: Project
  projectPath: string | null
  dirty: boolean
  /** Playhead in timeline seconds. */
  time: number
  playing: boolean
  selectedClipIds: string[]
  zoom: number // pixels per second on the timeline
  chat: ChatMessage[]
  canUndo: boolean
  canRedo: boolean

  apply(list: EditList | EditOp[], label: string): ApplyResult
  /** For changes outside the edit-list vocabulary (e.g. adding media assets). Still undoable. */
  replace(next: Project, label: string): void
  undo(): void
  redo(): void
  load(project: Project, path: string | null): void
  setTime(t: number): void
  setPlaying(p: boolean): void
  select(ids: string[]): void
  setZoom(z: number): void
  pushChat(m: ChatMessage): void
}

const history = new History()

export const useEditor = create<EditorState>((set, get) => ({
  project: createProject({ name: 'Untitled reel' }),
  projectPath: null,
  dirty: false,
  time: 0,
  playing: false,
  selectedClipIds: [],
  zoom: 80,
  chat: [],
  canUndo: false,
  canRedo: false,

  apply(list, label) {
    const before = get().project
    const result = applyEditList(before, list)
    if (result.changed) {
      history.push(before, label)
      set({ project: result.project, dirty: true, canUndo: true, canRedo: false })
    }
    return result
  },
  replace(next, label) {
    history.push(get().project, label)
    set({ project: next, dirty: true, canUndo: true, canRedo: false })
  },
  undo() {
    const prev = history.undo(get().project)
    if (prev) set({ project: prev, dirty: true, canUndo: history.canUndo, canRedo: history.canRedo })
  },
  redo() {
    const next = history.redo(get().project)
    if (next) set({ project: next, dirty: true, canUndo: history.canUndo, canRedo: history.canRedo })
  },
  load(project, path) {
    set({ project, projectPath: path, dirty: false, time: 0, selectedClipIds: [], chat: [] })
  },
  setTime: (time) => set({ time: Math.max(0, time) }),
  setPlaying: (playing) => set({ playing }),
  select: (selectedClipIds) => set({ selectedClipIds }),
  setZoom: (zoom) => set({ zoom: Math.min(600, Math.max(10, zoom)) }),
  pushChat: (m) => set({ chat: [...get().chat, m] }),
}))

/**
 * Keep captions in step with transcripts. Edit lists already re-time captions; this covers transcripts that
 * arrive or change outside an edit list (transcription finishing, a corrected word). refreshCaptions returns
 * the same object when nothing changes, so this never loops and never touches the undo stack.
 */
useEditor.subscribe((state, prev) => {
  if (state.project.transcripts === prev.project.transcripts || state.project.captions.length === 0) return
  const next = refreshCaptions(state.project)
  if (next !== state.project) useEditor.setState({ project: next })
})
