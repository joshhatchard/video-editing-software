import type { Clip, MediaClip, Project, Track } from '../schema'

export const EPS = 1e-6

export const clipEnd = (c: Clip): number => c.start + c.duration

/** Source time where a media clip stops playing. */
export const sourceOut = (c: MediaClip): number => c.sourceIn + c.duration * c.speed

/** Timeline time of a given source time inside a media clip (may fall outside the clip). */
export const sourceToTimeline = (c: MediaClip, sourceTime: number): number =>
  c.start + (sourceTime - c.sourceIn) / c.speed

export const timelineToSource = (c: MediaClip, t: number): number => c.sourceIn + (t - c.start) * c.speed

export function projectDuration(p: Project): number {
  let end = 0
  for (const t of p.tracks) for (const c of t.clips) end = Math.max(end, clipEnd(c))
  return end
}

export const mainTrack = (p: Project): Track | undefined =>
  p.tracks.find((t) => t.main) ?? p.tracks.find((t) => t.kind === 'video')

export function findClip(
  p: Project,
  clipId: string,
): { track: Track; clip: Clip; index: number } | undefined {
  for (const track of p.tracks) {
    const index = track.clips.findIndex((c) => c.id === clipId)
    if (index >= 0) return { track, clip: track.clips[index]!, index }
  }
  return undefined
}

export const sortClips = (t: Track): void => {
  t.clips.sort((a, b) => a.start - b.start)
}

/** Clips on a track that are visible/audible at timeline time t. */
export const clipsAt = (t: Track, time: number): Clip[] =>
  t.clips.filter((c) => c.start <= time + EPS && time < clipEnd(c) - EPS)

/** Shift every clip on the track that starts at or after `from` by `delta` seconds. */
export function shiftAfter(t: Track, from: number, delta: number): void {
  for (const c of t.clips) if (c.start >= from - EPS) c.start = Math.max(0, c.start + delta)
}

export const snapToFrame = (time: number, fps: number): number => Math.round(time * fps) / fps
