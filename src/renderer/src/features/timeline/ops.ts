import { EPS, clipEnd, findClip, snapToFrame } from '@shared/engine'
import type { Clip, EditOp, Project, Track } from '@shared/schema'

/**
 * Pure planning for timeline gestures. Each function looks at the project, works out what the gesture
 * should do (with clamping, so a drag never produces an op the engine would reject), and returns the
 * edit ops to send through `useEditor().apply`. No React, no store: everything here is unit-tested.
 */

/** Clips within this distance (seconds) count as touching; matches the engine's transition check. */
export const ADJACENT = 0.05

export type LaneKind = 'video' | 'audio' | 'text'

/** Which kind of track a clip may live on. Images and video go on video tracks. */
export function laneOf(project: Project, clip: Clip): LaneKind {
  if (clip.type === 'text') return 'text'
  const asset = project.media.find((m) => m.id === clip.mediaId)
  return asset?.kind === 'audio' ? 'audio' : 'video'
}

export const trackAccepts = (project: Project, track: Track, clip: Clip): boolean =>
  !track.locked && track.kind === laneOf(project, clip)

const overlaps = (aStart: number, aEnd: number, b: Clip): boolean =>
  b.start < aEnd - EPS && clipEnd(b) > aStart + EPS

// ---------------------------------------------------------------------------
// Move
// ---------------------------------------------------------------------------

export interface Placement {
  clipId: string
  trackId: string
  start: number
}

export interface MovePlan {
  ok: boolean
  /** Where each moved clip ends up (for the drag ghost). */
  placements: Placement[]
  ops: EditOp[]
  reason?: string
}

/**
 * Move `primaryId` so it starts at `proposedStart`, carrying the rest of `selection` by the same delta.
 * A single clip may also change track (`targetTrackId`); when the spot is taken it slides to the nearest
 * free gap that fits. Several clips keep their tracks and refuse to land on other clips.
 */
export function planMove(
  project: Project,
  primaryId: string,
  selection: string[],
  proposedStart: number,
  targetTrackId?: string,
): MovePlan {
  const primary = findClip(project, primaryId)
  if (!primary) return fail('clip not found')
  const ids = selection.includes(primaryId) ? selection : [primaryId]
  const moving = ids
    .map((id) => findClip(project, id))
    .filter((h): h is NonNullable<typeof h> => !!h && !h.track.locked)
  if (!moving.some((h) => h.clip.id === primaryId)) return fail('track is locked')
  const movingIds = new Set(moving.map((h) => h.clip.id))

  // Single clip: may change track and slide into a free gap.
  if (moving.length === 1) {
    const target = targetTrackId ? project.tracks.find((t) => t.id === targetTrackId) : primary.track
    if (!target) return fail('track not found')
    if (!trackAccepts(project, target, primary.clip)) return fail(`can't go on a ${target.kind} track`)
    const start = freeSlot(target, primary.clip, Math.max(0, proposedStart), movingIds)
    if (start === null) return fail('no room on that track')
    if (Math.abs(start - primary.clip.start) < EPS && target.id === primary.track.id)
      return { ok: true, placements: [{ clipId: primaryId, trackId: target.id, start }], ops: [] }
    return {
      ok: true,
      placements: [{ clipId: primaryId, trackId: target.id, start }],
      ops: [
        {
          op: 'moveClip',
          clipId: primaryId,
          start,
          ...(target.id !== primary.track.id ? { trackId: target.id } : {}),
        },
      ],
    }
  }

  // Several clips: same delta for all, never below zero, no landing on still clips.
  const minStart = Math.min(...moving.map((h) => h.clip.start))
  const delta = Math.max(proposedStart - primary.clip.start, -minStart)
  const placements = moving.map((h) => ({
    clipId: h.clip.id,
    trackId: h.track.id,
    start: Math.max(0, h.clip.start + delta),
  }))
  for (const pl of placements) {
    const hit = moving.find((h) => h.clip.id === pl.clipId)!
    const end = pl.start + hit.clip.duration
    const clash = hit.track.clips.find((c) => !movingIds.has(c.id) && overlaps(pl.start, end, c))
    if (clash) return { ok: false, placements, ops: [], reason: 'would land on another clip' }
  }
  if (Math.abs(delta) < EPS) return { ok: true, placements, ops: [] }
  // Order so clips never pass through each other mid-list: rightmost first when moving right.
  const ordered = [...placements].sort((a, b) => {
    const sa = findClip(project, a.clipId)!.clip.start
    const sb = findClip(project, b.clipId)!.clip.start
    return delta > 0 ? sb - sa : sa - sb
  })
  return {
    ok: true,
    placements,
    ops: ordered.map((pl) => ({ op: 'moveClip', clipId: pl.clipId, start: pl.start })),
  }
}

/**
 * Nearest start to `proposed` where `clip` fits on `track` without touching other clips
 * (ignoring `ignore`). Null if the clip fits nowhere near (never happens on an open-ended track,
 * but kept for safety).
 */
export function freeSlot(track: Track, clip: Clip, proposed: number, ignore: Set<string>): number | null {
  const others = track.clips.filter((c) => !ignore.has(c.id)).sort((a, b) => a.start - b.start)
  const fits = (s: number) => s >= -EPS && !others.some((c) => overlaps(s, s + clip.duration, c))
  if (fits(proposed)) return Math.max(0, proposed)
  const candidates: number[] = [0]
  for (const c of others) candidates.push(clipEnd(c), c.start - clip.duration)
  let best: number | null = null
  for (const s of candidates) {
    if (!fits(s)) continue
    if (best === null || Math.abs(s - proposed) < Math.abs(best - proposed)) best = Math.max(0, s)
  }
  return best
}

// ---------------------------------------------------------------------------
// Trim
// ---------------------------------------------------------------------------

export type Edge = 'start' | 'end'

export interface TrimBounds {
  min: number
  max: number
}

/** How far an edge may go: not over neighbours, not past the media's own length, at least one frame long. */
export function trimBounds(project: Project, clipId: string, edge: Edge): TrimBounds | null {
  const hit = findClip(project, clipId)
  if (!hit || hit.track.locked) return null
  const { clip, track } = hit
  const frame = 1 / project.settings.fps
  const sorted = [...track.clips].sort((a, b) => a.start - b.start)
  const i = sorted.findIndex((c) => c.id === clipId)
  const prev = sorted[i - 1]
  const next = sorted[i + 1]
  const asset = clip.type === 'media' ? project.media.find((m) => m.id === clip.mediaId) : undefined
  // Stills and text can stretch forever; video and audio stop where the file does.
  const finite = !!asset && asset.kind !== 'image' && asset.duration > 0

  if (edge === 'start') {
    let min = prev ? clipEnd(prev) : 0
    if (clip.type === 'media' && finite) min = Math.max(min, clip.start - clip.sourceIn / clip.speed)
    return { min: Math.max(0, min), max: clipEnd(clip) - frame }
  }
  let max = next ? next.start : Infinity
  if (clip.type === 'media' && finite && asset)
    max = Math.min(max, clip.start + (asset.duration - clip.sourceIn) / clip.speed)
  return { min: clip.start + frame, max }
}

export interface TrimPlan {
  ok: boolean
  start: number
  duration: number
  /** Source in point after the trim (media clips). */
  sourceIn?: number
  ops: EditOp[]
  /** Later clips that move with a ripple trim (for the drag ghost). */
  shifts?: Placement[]
}

/** Drag one edge of a clip to `proposed` (timeline seconds), clamped to `trimBounds`. */
export function planTrim(project: Project, clipId: string, edge: Edge, proposed: number): TrimPlan {
  const hit = findClip(project, clipId)
  const bounds = trimBounds(project, clipId, edge)
  if (!hit || !bounds) return { ok: false, start: 0, duration: 0, ops: [] }
  const { clip } = hit
  const fps = project.settings.fps
  // Clamp after frame-snapping so the result never steps back over a bound.
  const t = Math.min(bounds.max, Math.max(bounds.min, snapToFrame(proposed, fps)))
  if (edge === 'start') {
    const duration = clipEnd(clip) - t
    if (Math.abs(t - clip.start) < EPS)
      return { ok: true, start: clip.start, duration: clip.duration, ops: [] }
    return { ok: true, start: t, duration, ops: [{ op: 'trimClip', clipId, start: t }] }
  }
  const duration = t - clip.start
  if (Math.abs(duration - clip.duration) < EPS)
    return { ok: true, start: clip.start, duration: clip.duration, ops: [] }
  return { ok: true, start: clip.start, duration, ops: [{ op: 'trimClip', clipId, duration }] }
}

/**
 * Ripple trim: the clip keeps its start, and every later clip on the track moves by the same amount,
 * so no gap opens and nothing overlaps. Dragging the start edge removes (or brings back) the head of
 * the clip; dragging the end edge changes its tail. `proposed` is the timeline time of the dragged edge.
 */
export function planRippleTrim(project: Project, clipId: string, edge: Edge, proposed: number): TrimPlan {
  const hit = findClip(project, clipId)
  if (!hit || hit.track.locked) return { ok: false, start: 0, duration: 0, ops: [] }
  const { clip, track } = hit
  const fps = project.settings.fps
  const frame = 1 / fps
  const asset = clip.type === 'media' ? project.media.find((m) => m.id === clip.mediaId) : undefined
  const finite = !!asset && asset.kind !== 'image' && asset.duration > 0
  const t = snapToFrame(proposed, fps)
  const oldEnd = clipEnd(clip)

  let duration: number
  let sourceIn = clip.type === 'media' ? clip.sourceIn : undefined
  if (edge === 'end') {
    let max = Infinity
    if (clip.type === 'media' && finite && asset) max = (asset.duration - clip.sourceIn) / clip.speed
    duration = Math.min(max, Math.max(frame, t - clip.start))
  } else {
    // How much of the head to remove (negative brings source back).
    const minDelta = clip.type === 'media' && finite ? -clip.sourceIn / clip.speed : -Infinity
    const delta = Math.min(clip.duration - frame, Math.max(minDelta, t - clip.start))
    duration = clip.duration - delta
    if (clip.type === 'media') sourceIn = Math.max(0, clip.sourceIn + delta * clip.speed)
  }
  const shift = clip.start + duration - oldEnd
  if (Math.abs(shift) < EPS)
    return { ok: true, start: clip.start, duration: clip.duration, sourceIn, ops: [] }

  const later = track.clips
    .filter((c) => c.id !== clipId && c.start >= oldEnd - EPS)
    .sort((a, b) => a.start - b.start)
  const shifts = later.map((c) => ({ clipId: c.id, trackId: track.id, start: Math.max(0, c.start + shift) }))
  const trim: EditOp =
    edge === 'end'
      ? { op: 'trimClip', clipId, duration }
      : clip.type === 'media'
        ? { op: 'trimClip', clipId, duration, sourceIn }
        : { op: 'trimClip', clipId, duration }
  // Growing: make room first (rightmost first). Shrinking: trim first, then close up (leftmost first).
  const moves: EditOp[] = (shift > 0 ? [...shifts].reverse() : shifts).map((s) => ({
    op: 'moveClip',
    clipId: s.clipId,
    start: s.start,
  }))
  return {
    ok: true,
    start: clip.start,
    duration,
    sourceIn,
    shifts,
    ops: shift > 0 ? [...moves, trim] : [trim, ...moves],
  }
}

// ---------------------------------------------------------------------------
// Box selection
// ---------------------------------------------------------------------------

/** Clips on `trackIds` (unlocked) that overlap the time range [t0, t1]. */
export function clipsInBox(project: Project, trackIds: string[], t0: number, t1: number): string[] {
  const lo = Math.min(t0, t1)
  const hi = Math.max(t0, t1)
  const want = new Set(trackIds)
  const out: string[] = []
  for (const t of project.tracks) {
    if (!want.has(t.id) || t.locked) continue
    for (const c of t.clips) if (c.start < hi && clipEnd(c) > lo) out.push(c.id)
  }
  return out
}

// ---------------------------------------------------------------------------
// Split / delete
// ---------------------------------------------------------------------------

const inside = (c: Clip, t: number) => t > c.start + EPS && t < clipEnd(c) - EPS

/**
 * Split at `time`: the selected clips under the playhead, or, when none of those are, every clip under
 * the playhead on unlocked tracks.
 */
export function planSplit(project: Project, selection: string[], time: number): EditOp[] {
  const sel = new Set(selection)
  const under: Clip[] = []
  const selectedUnder: Clip[] = []
  for (const t of project.tracks) {
    if (t.locked) continue
    for (const c of t.clips) {
      if (!inside(c, time)) continue
      under.push(c)
      if (sel.has(c.id)) selectedUnder.push(c)
    }
  }
  const targets = selectedUnder.length ? selectedUnder : under
  return targets.map((c) => ({ op: 'splitClip', clipId: c.id, at: time }))
}

/** Delete the selected clips (skipping locked tracks). With `ripple`, later clips on the same track close the gap. */
export function planDelete(project: Project, selection: string[], ripple: boolean): EditOp[] {
  const hits = selection
    .map((id) => findClip(project, id))
    .filter((h): h is NonNullable<typeof h> => !!h && !h.track.locked)
  // Right to left, so each ripple shift leaves the positions of the ones still to delete untouched.
  hits.sort((a, b) => b.clip.start - a.clip.start)
  return hits.map((h) => ({ op: 'deleteClip', clipId: h.clip.id, ripple }))
}

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

/** Sorted, de-duplicated clip edges across all tracks (where Up/Down jump to). */
export function editPoints(project: Project): number[] {
  const pts = new Set<number>([0])
  for (const t of project.tracks)
    for (const c of t.clips) {
      pts.add(round(c.start))
      pts.add(round(clipEnd(c)))
    }
  return [...pts].sort((a, b) => a - b)
}

export function prevEditPoint(project: Project, time: number): number {
  const pts = editPoints(project).filter((p) => p < time - 1e-4)
  return pts.length ? pts[pts.length - 1]! : 0
}

export function nextEditPoint(project: Project, time: number): number {
  return editPoints(project).find((p) => p > time + 1e-4) ?? time
}

const round = (t: number) => Math.round(t * 1e6) / 1e6

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

export interface Cut {
  trackId: string
  fromClipId: string
  toClipId: string
  time: number
  transitionId?: string
}

/** Points on a track where one clip runs straight into the next, with the transition there if any. */
export function cutsOnTrack(project: Project, track: Track): Cut[] {
  const sorted = [...track.clips].sort((a, b) => a.start - b.start)
  const out: Cut[] = []
  for (let i = 0; i + 1 < sorted.length; i++) {
    const a = sorted[i]!
    const b = sorted[i + 1]!
    if (Math.abs(clipEnd(a) - b.start) > ADJACENT) continue
    const tr = project.transitions.find((x) => x.fromClipId === a.id && x.toClipId === b.id)
    out.push({ trackId: track.id, fromClipId: a.id, toClipId: b.id, time: b.start, transitionId: tr?.id })
  }
  return out
}

function fail(reason: string): MovePlan {
  return { ok: false, placements: [], ops: [], reason }
}
