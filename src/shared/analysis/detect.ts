import type { AnalysisSettings, CutSuggestion, RetakeGroup, TimeRange, Transcript } from '../schema'

/**
 * Pure detectors over transcripts and silence ranges. The main process (src/main/analysis) gets
 * silences from ffmpeg `silencedetect`, then calls these to build CutSuggestions.
 * TODO(WS5 analysis): implement and unit-test each one against hand-written transcripts.
 */
export function findFillers(_t: Transcript, _s: AnalysisSettings): CutSuggestion[] {
  return []
}

/** Repeated words/partial words ("I- I- I think"). */
export function findStutters(_t: Transcript, _s: AnalysisSettings): CutSuggestion[] {
  return []
}

/** Lines said more than once; keep the last complete, fluent take by default. */
export function findRetakes(_t: Transcript, _s: AnalysisSettings): RetakeGroup[] {
  return []
}

/** Silences longer than settings.minSilence, shrunk by settings.padding on each side. */
export function silencesToCuts(
  _mediaId: string,
  _silences: TimeRange[],
  _s: AnalysisSettings,
): CutSuggestion[] {
  return []
}

/** Merge overlapping suggestions so the edit list has no overlapping cuts. */
export function mergeSuggestions(list: CutSuggestion[]): CutSuggestion[] {
  return [...list].sort((a, b) => a.sourceStart - b.sourceStart)
}
