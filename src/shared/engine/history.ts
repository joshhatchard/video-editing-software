import type { Project } from '../schema'

/** Snapshot undo/redo. Projects are immutable (immer), so snapshots share structure and are cheap. */
export class History {
  private past: { project: Project; label: string }[] = []
  private future: { project: Project; label: string }[] = []
  constructor(private readonly limit = 200) {}

  push(before: Project, label: string): void {
    this.past.push({ project: before, label })
    if (this.past.length > this.limit) this.past.shift()
    this.future = []
  }
  undo(current: Project): Project | undefined {
    const prev = this.past.pop()
    if (!prev) return undefined
    this.future.push({ project: current, label: prev.label })
    return prev.project
  }
  redo(current: Project): Project | undefined {
    const next = this.future.pop()
    if (!next) return undefined
    this.past.push({ project: current, label: next.label })
    return next.project
  }
  get canUndo(): boolean {
    return this.past.length > 0
  }
  get canRedo(): boolean {
    return this.future.length > 0
  }
  get undoLabel(): string | undefined {
    return this.past.at(-1)?.label
  }
}
