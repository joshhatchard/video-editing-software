import { clipEnd, snapToFrame } from '@shared/engine'
import type { Project } from '@shared/schema'

export type SnapKind = 'clip' | 'playhead' | 'origin' | 'transition'
export interface SnapPoint {
  time: number
  kind: SnapKind
}

/** How close (in pixels) an edge must be to a snap point to jump to it. */
export const SNAP_PX = 8

/** Every place an edge may snap to: timeline start, the playhead, and the edges of clips not being moved. */
export function snapPoints(project: Project, playhead: number, exclude: Iterable<string> = []): SnapPoint[] {
  const skip = new Set(exclude)
  const pts: SnapPoint[] = [
    { time: 0, kind: 'origin' },
    { time: playhead, kind: 'playhead' },
  ]
  for (const t of project.tracks)
    for (const c of t.clips) {
      if (skip.has(c.id)) continue
      pts.push({ time: c.start, kind: 'clip' }, { time: clipEnd(c), kind: 'clip' })
    }
  pts.sort((a, b) => a.time - b.time)
  return pts
}

export interface SnapResult {
  /** The time after snapping (always frame-aligned). */
  time: number
  /** The snap point used, if one was close enough. */
  snappedTo?: SnapPoint
}

/**
 * Snap a single time. With snapping on, it jumps to the nearest point within `SNAP_PX`; either way the
 * result is frame-aligned so cuts land on real frames.
 */
export function snapTime(
  time: number,
  points: SnapPoint[],
  opts: { zoom: number; fps: number; enabled: boolean },
): SnapResult {
  if (opts.enabled) {
    const hit = nearest(time, points, SNAP_PX / opts.zoom)
    if (hit) return { time: hit.time, snappedTo: hit }
  }
  return { time: snapToFrame(time, opts.fps) }
}

/**
 * Snap a moving span (e.g. a dragged clip): try both its start and its end and pick whichever
 * edge is closer to a snap point. Returns the new start.
 */
export function snapSpan(
  start: number,
  duration: number,
  points: SnapPoint[],
  opts: { zoom: number; fps: number; enabled: boolean },
): SnapResult & { edge?: 'start' | 'end' } {
  if (opts.enabled) {
    const threshold = SNAP_PX / opts.zoom
    const a = nearest(start, points, threshold)
    const b = nearest(start + duration, points, threshold)
    const da = a ? Math.abs(a.time - start) : Infinity
    const db = b ? Math.abs(b.time - (start + duration)) : Infinity
    if (a && da <= db) return { time: Math.max(0, a.time), snappedTo: a, edge: 'start' }
    if (b) return { time: Math.max(0, b.time - duration), snappedTo: b, edge: 'end' }
  }
  return { time: Math.max(0, snapToFrame(start, opts.fps)) }
}

function nearest(time: number, points: SnapPoint[], threshold: number): SnapPoint | undefined {
  let best: SnapPoint | undefined
  let bestD = threshold
  for (const p of points) {
    const d = Math.abs(p.time - time)
    // Prefer the playhead on ties, it is what people aim for.
    if (d < bestD || (d === bestD && best && p.kind === 'playhead')) {
      best = p
      bestD = d
    }
  }
  return best
}
