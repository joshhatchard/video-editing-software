import type { Track } from '@shared/schema'

/** Width of the sticky track-header column, in pixels. */
export const HEADER_W = 156
export const RULER_H = 24
/** Seconds of empty timeline kept after the last clip so there is room to drag. */
export const TAIL_SECONDS = 20
/** Pixels the pointer must travel before a press on a clip becomes a drag. */
export const DRAG_THRESHOLD = 3

export function rowHeight(track: Track): number {
  if (track.kind === 'video') return track.main ? 60 : 44
  if (track.kind === 'audio') return 40
  return 30
}

export const CLIP_COLORS: Record<'video' | 'audio' | 'text', string> = {
  video: 'bg-[#3b3170] border-[#7c5cff]',
  audio: 'bg-[#163d3a] border-[#2fbfa5]',
  text: 'bg-[#4a3416] border-[#f0a23b]',
}

export const WAVE_COLORS: Record<'video' | 'audio', string> = {
  video: 'rgba(236,236,241,0.55)',
  audio: 'rgba(120,235,210,0.9)',
}
