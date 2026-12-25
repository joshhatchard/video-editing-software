import { create } from 'zustand'

/**
 * Timeline-only view state that is not part of the project or the shared editor store.
 * `shuttleRate` is exported so the preview (WS3) can read it if it wants to show the J/K/L speed.
 */
export interface TimelineUiState {
  snapping: boolean
  /** J/K/L speed: 0 stopped, 1 normal play (driven by the editor's `playing`), anything else driven by the timeline. */
  shuttleRate: number
  setSnapping(on: boolean): void
  setShuttleRate(rate: number): void
}

export const useTimelineUi = create<TimelineUiState>((set) => ({
  snapping: true,
  shuttleRate: 0,
  setSnapping: (snapping) => set({ snapping }),
  setShuttleRate: (shuttleRate) => set({ shuttleRate }),
}))
