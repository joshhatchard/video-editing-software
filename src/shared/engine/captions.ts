import type { CaptionCue, Project } from '../schema'

/**
 * Build caption cues in TIMELINE time from the transcripts of clips on the main track.
 * Words cut out of the edit disappear; words inside kept clips are mapped through sourceIn/speed.
 *
 * TODO(WS1 engine): implement. Split cues by `maxWordsPerCue` for 'word' mode and by sentence/pause for 'phrase' mode.
 */
export function buildCaptionCues(
  _project: Project,
  _mode: 'word' | 'phrase',
  _maxWordsPerCue = 3,
): CaptionCue[] {
  return []
}
