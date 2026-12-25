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

/** Top and bottom (content pixels, below the ruler) of each track row, in track order. */
export function rowBands(tracks: Track[]): { trackId: string; top: number; bottom: number }[] {
  let y = RULER_H
  return tracks.map((t) => {
    const top = y
    y += rowHeight(t)
    return { trackId: t.id, top, bottom: y }
  })
}

/** The track under a content-space y, if any. */
export function trackAtContentY(tracks: Track[], y: number): string | undefined {
  return rowBands(tracks).find((b) => y >= b.top && y < b.bottom)?.trackId
}

/** Tracks whose rows overlap the content-space band [y0, y1]. */
export function tracksInBand(tracks: Track[], y0: number, y1: number): string[] {
  const lo = Math.min(y0, y1)
  const hi = Math.max(y0, y1)
  return rowBands(tracks)
    .filter((b) => b.bottom > lo && b.top < hi)
    .map((b) => b.trackId)
}
