import { current, isDraft, produce, type Draft } from 'immer'
import {
  DEFAULT_TRANSFORM,
  TextStyle,
  type ApplyOpResult,
  type Clip,
  type EditList,
  type EditOp,
  type MediaClip,
  type Project,
  type TextClip,
  type Track,
} from '../schema'
import { newId } from './ids'
import { ASPECT_SIZES } from './project'
import {
  EPS,
  clipEnd,
  findClip,
  mainTrack,
  shiftAfter,
  sortClips,
  sourceOut,
  sourceToTimeline,
} from './timeline'

export class EditError extends Error {}
export class NotImplementedError extends EditError {
  constructor(op: string) {
    super(`'${op}' is not implemented yet`)
  }
}

export interface ApplyResult {
  project: Project
  results: ApplyOpResult[]
  /** True if at least one op applied. */
  changed: boolean
}

/**
 * Apply an AI or UI edit list as one atomic step. Ops run in order; a failing op is skipped and
 * reported, the rest still apply. The input project is never mutated.
 *
 * Ops that need the outside world (library items, text-to-speech) must be resolved to media ids
 * BEFORE calling this — see `resolveEditList` in src/renderer/src/features/ai-chat.
 */
export function applyEditList(
  project: Project,
  list: EditList | EditOp[],
  now = new Date().toISOString(),
): ApplyResult {
  const ops = Array.isArray(list) ? list : list.ops
  const results: ApplyOpResult[] = []
  const next = produce(project, (draft) => {
    ops.forEach((op, index) => {
      try {
        applyOp(draft, op)
        results.push({ index, op: op.op, ok: true })
      } catch (e) {
        results.push({ index, op: op.op, ok: false, error: e instanceof Error ? e.message : String(e) })
      }
    })
    dropDanglingTransitions(draft)
    if (results.some((r) => r.ok)) draft.updatedAt = now
  })
  return { project: next, results, changed: results.some((r) => r.ok) }
}

type P = Draft<Project>

function applyOp(p: P, op: EditOp): void {
  switch (op.op) {
    case 'cutSource':
      return cutSource(p, op.mediaId, op.sourceStart, op.sourceEnd)
    case 'cutTimeline': {
      const tracks = op.trackIds
        ? p.tracks.filter((t) => op.trackIds!.includes(t.id))
        : p.tracks.filter((t) => !t.locked)
      if (op.end <= op.start) throw new EditError('end must be after start')
      for (const t of tracks) cutTrackRange(t, op.start, op.end, op.ripple)
      return
    }
    case 'splitClip': {
      const hit = mustFind(p, op.clipId)
      splitAt(hit.track, hit.clip, op.at)
      return
    }
    case 'deleteClip': {
      const hit = mustFind(p, op.clipId)
      hit.track.clips.splice(hit.index, 1)
      if (op.ripple) shiftAfter(hit.track, clipEnd(hit.clip), -hit.clip.duration)
      return
    }
    case 'moveClip': {
      const hit = mustFind(p, op.clipId)
      const target = op.trackId ? p.tracks.find((t) => t.id === op.trackId) : hit.track
      if (!target) throw new EditError(`track ${op.trackId} not found`)
      const end = op.start + hit.clip.duration
      const clash = target.clips.find(
        (c) => c.id !== hit.clip.id && c.start < end - EPS && clipEnd(c) > op.start + EPS,
      )
      if (clash) throw new EditError(`would overlap clip ${clash.id}`)
      hit.track.clips.splice(hit.index, 1)
      hit.clip.start = op.start
      target.clips.push(hit.clip)
      sortClips(target)
      return
    }
    case 'trimClip': {
      const hit = mustFind(p, op.clipId)
      const c = hit.clip
      if (op.start !== undefined) {
        const delta = op.start - c.start
        if (c.type === 'media') c.sourceIn = Math.max(0, c.sourceIn + delta * c.speed)
        c.start = op.start
        c.duration = c.duration - delta
      }
      if (op.sourceIn !== undefined && c.type === 'media') c.sourceIn = op.sourceIn
      if (op.duration !== undefined) c.duration = op.duration
      if (c.duration <= EPS) throw new EditError('trim leaves nothing')
      sortClips(hit.track)
      return
    }
    case 'setClipProps': {
      const hit = mustFind(p, op.clipId)
      const c = hit.clip
      if (op.label !== undefined) c.label = op.label
      if (c.type !== 'media') {
        if (op.speed ?? op.volume ?? op.fadeIn ?? op.fadeOut)
          throw new EditError('speed/volume/fades only apply to media clips')
        return
      }
      if (op.speed !== undefined) {
        const srcLen = c.duration * c.speed
        c.speed = op.speed
        c.duration = srcLen / op.speed
      }
      if (op.volume !== undefined) c.volume = op.volume
      if (op.fadeIn !== undefined) c.fadeIn = op.fadeIn
      if (op.fadeOut !== undefined) c.fadeOut = op.fadeOut
      return
    }
    case 'addTransition': {
      const a = mustFind(p, op.fromClipId)
      const b = mustFind(p, op.toClipId)
      if (a.track.id !== b.track.id) throw new EditError('transition clips must be on the same track')
      if (Math.abs(clipEnd(a.clip) - b.clip.start) > 0.05) throw new EditError('clips are not adjacent')
      p.transitions = p.transitions.filter(
        (t) => !(t.fromClipId === op.fromClipId && t.toClipId === op.toClipId),
      )
      p.transitions.push({
        id: newId('tr'),
        type: op.type,
        trackId: a.track.id,
        fromClipId: a.clip.id,
        toClipId: b.clip.id,
        duration: op.duration,
        params: {},
      })
      return
    }
    case 'removeTransition':
      p.transitions = p.transitions.filter((t) => t.id !== op.transitionId)
      return
    case 'addEffect': {
      const c = mustFind(p, op.clipId).clip
      if (c.type !== 'media') throw new EditError('effects only apply to media clips')
      c.effects.push({ id: newId('fx'), ...op.effect })
      return
    }
    case 'removeEffect': {
      const c = mustFind(p, op.clipId).clip
      if (c.type !== 'media') throw new EditError('effects only apply to media clips')
      c.effects = c.effects.filter((e) => e.id !== op.effectId)
      return
    }
    case 'addText': {
      const track = p.tracks.find((t) => t.kind === 'text') ?? pushTrack(p, { kind: 'text', name: 'Text' })
      const base = TextStyle.parse({})
      const headline = op.role === 'headline'
      const clip: TextClip = {
        id: newId('clip'),
        type: 'text',
        role: op.role,
        text: op.text,
        start: op.start,
        duration: op.duration,
        style: { ...base, ...(headline ? HEADLINE_STYLE : {}), ...op.style },
        transform: { ...DEFAULT_TRANSFORM, y: op.y ?? (headline ? 0.12 : 0.5) },
        animationIn: op.animationIn ?? (headline ? 'none' : 'pop'),
        animationOut: 'none',
      }
      placeOnFreeTrack(p, track, clip)
      return
    }
    case 'updateText': {
      const c = mustFind(p, op.clipId).clip
      if (c.type !== 'text') throw new EditError('not a text clip')
      if (op.text !== undefined) c.text = op.text
      if (op.style) Object.assign(c.style, op.style)
      return
    }
    case 'setAspect': {
      p.settings.aspect = op.aspect
      if (op.aspect !== 'custom') Object.assign(p.settings, ASPECT_SIZES[op.aspect])
      return
    }
    // Owned by the engine workstream (WS1); see docs/WORKSTREAMS.md.
    case 'insertMedia':
    case 'setCaptions':
    case 'addMusic':
    case 'addVoiceover':
      throw new NotImplementedError(op.op)
    default: {
      const never: never = op
      throw new EditError(`unknown op ${(never as { op: string }).op}`)
    }
  }
}

export const HEADLINE_STYLE: Partial<TextStyle> = {
  color: '#000000',
  backgroundColor: '#ffffff',
  fontWeight: 700,
  fontSize: 0.032,
  shadow: false,
}

function mustFind(p: P, clipId: string): { track: Draft<Track>; clip: Draft<Clip>; index: number } {
  const hit = findClip(p as Project, clipId) as
    { track: Draft<Track>; clip: Draft<Clip>; index: number } | undefined
  if (!hit) throw new EditError(`clip ${clipId} not found`)
  return hit
}

function pushTrack(p: P, t: Pick<Track, 'kind' | 'name'>): Draft<Track> {
  const track: Track = {
    id: newId('trk'),
    main: false,
    muted: false,
    hidden: false,
    locked: false,
    volume: 1,
    clips: [],
    ...t,
  }
  p.tracks.push(track)
  return p.tracks[p.tracks.length - 1]!
}

/** Put a clip on `preferred` if free at that time, else on another track of the same kind, else a new one. */
function placeOnFreeTrack(p: P, preferred: Draft<Track>, clip: Clip): void {
  const free = (t: Draft<Track>) =>
    !t.locked && !t.clips.some((c) => c.start < clipEnd(clip) - EPS && clipEnd(c) > clip.start + EPS)
  const track = free(preferred)
    ? preferred
    : (p.tracks.find((t) => t.kind === preferred.kind && free(t)) ??
      pushTrack(p, { kind: preferred.kind, name: preferred.name }))
  track.clips.push(clip)
  sortClips(track)
}

/** Split a clip into two at timeline time `at`. Returns the right-hand piece. */
export function splitAt(track: Draft<Track>, clip: Draft<Clip>, at: number): Draft<Clip> {
  if (at <= clip.start + EPS || at >= clipEnd(clip) - EPS)
    throw new EditError('split point is outside the clip')
  const leftDur = at - clip.start
  const right = structuredClone(isDraft(clip) ? current(clip) : clip) as Draft<Clip>
  right.id = newId('clip')
  right.start = at
  right.duration = clip.duration - leftDur
  if (right.type === 'media' && clip.type === 'media') {
    right.sourceIn = clip.sourceIn + leftDur * clip.speed
    right.effects = right.effects
      .filter((e) => e.offset >= leftDur)
      .map((e) => ({ ...e, offset: e.offset - leftDur }))
    clip.effects = clip.effects.filter((e) => e.offset < leftDur)
    right.fadeIn = 0
    clip.fadeOut = 0
  }
  clip.duration = leftDur
  track.clips.push(right)
  sortClips(track)
  return right
}

/** Remove timeline range [start, end) from a track, optionally closing the gap. */
export function cutTrackRange(track: Draft<Track>, start: number, end: number, ripple: boolean): void {
  if (track.locked) return
  for (const c of [...track.clips]) {
    const cEnd = clipEnd(c)
    if (cEnd <= start + EPS || c.start >= end - EPS) continue
    if (c.start < start - EPS && cEnd > end + EPS) {
      const right = splitAt(track, c, start)
      trimLeft(right, end - start)
    } else if (c.start >= start - EPS && cEnd <= end + EPS) {
      track.clips.splice(track.clips.indexOf(c), 1)
    } else if (c.start < start - EPS) {
      c.duration = start - c.start
    } else {
      trimLeft(c, end - c.start)
    }
  }
  if (ripple) shiftAfter(track, end, -(end - start))
  sortClips(track)
}

function trimLeft(c: Draft<Clip>, amount: number): void {
  c.start += amount
  c.duration -= amount
  if (c.type === 'media') {
    c.sourceIn += amount * c.speed
    c.effects = c.effects
      .map((e) => ({ ...e, offset: e.offset - amount }))
      .filter((e) => e.offset + e.duration > 0)
  }
}

/**
 * Remove [sourceStart, sourceEnd) of a media file from the main track, closing the gap there and
 * shifting later clips on other tracks by the same amount (clips that straddle the cut on other tracks are left alone).
 */
function cutSource(p: P, mediaId: string, sourceStart: number, sourceEnd: number): void {
  if (sourceEnd <= sourceStart) throw new EditError('sourceEnd must be after sourceStart')
  const main = mainTrack(p as Project) as Draft<Track> | undefined
  if (!main) throw new EditError('project has no main track')
  const hits = main.clips
    .filter((c): c is Draft<MediaClip> => c.type === 'media' && c.mediaId === mediaId)
    .filter((c) => c.sourceIn < sourceEnd - EPS && sourceOut(c) > sourceStart + EPS)
  if (hits.length === 0) throw new EditError('that part of the footage is not on the main track')
  // Latest first, so earlier timeline positions stay valid while we ripple.
  const ranges = hits
    .map((c) => {
      const s = Math.max(sourceStart, c.sourceIn)
      const e = Math.min(sourceEnd, sourceOut(c))
      return { start: sourceToTimeline(c, s), end: sourceToTimeline(c, e) }
    })
    .sort((a, b) => b.start - a.start)
  for (const r of ranges) {
    cutTrackRange(main, r.start, r.end, true)
    for (const t of p.tracks) if (t !== main && !t.locked) shiftAfter(t, r.end, -(r.end - r.start))
  }
}

function dropDanglingTransitions(p: P): void {
  const live = new Map<string, Clip>()
  for (const t of p.tracks) for (const c of t.clips) live.set(c.id, c)
  p.transitions = p.transitions.filter((tr) => {
    const a = live.get(tr.fromClipId)
    const b = live.get(tr.toClipId)
    return a && b && Math.abs(clipEnd(a) - b.start) <= 0.05
  })
}
