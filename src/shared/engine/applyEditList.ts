import { produce, type Draft } from 'immer'
import {
  DEFAULT_TRANSFORM,
  TextStyle,
  type ApplyOpResult,
  type Clip,
  type EditList,
  type EditOp,
  type MediaAsset,
  type MediaClip,
  type Project,
  type TextClip,
  type Track,
} from '../schema'
import { refreshCaptionCues, setCaptions } from './captions'
import { EditError } from './errors'
import { newId } from './ids'
import { setKeyframes, scaleKeyframes, shiftKeyframes, sliceKeyframes, writeKeyframes } from './keyframes'
import { addMusic, insertMedia } from './media'
import { definedOnly, setClipProps, setTrackProps } from './props'
import { insertTrack, placeOnFreeTrack, trackProblems } from './placement'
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
import { cutTrackRange, followRemoval, followRetime, splitAt } from './trackOps'

export { EditError, NotImplementedError } from './errors'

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
  let next = project
  ops.forEach((op, index) => {
    try {
      // Each op runs in its own draft, so an op that throws halfway leaves no partial change.
      next = produce(next, (draft) => {
        applyOp(draft, op)
        guardTracks(next, draft)
      })
      results.push({ index, op: op.op, ok: true })
    } catch (e) {
      results.push({ index, op: op.op, ok: false, error: e instanceof Error ? e.message : String(e) })
    }
  })
  const changed = results.some((r) => r.ok)
  if (changed)
    next = produce(next, (draft) => {
      dropDanglingTransitions(draft)
      // Captions follow the edit: cut words vanish, kept words move with their footage.
      refreshCaptionCues(draft)
      draft.updatedAt = now
    })
  return { project: next, results, changed }
}

/**
 * Reject an op that left any track with overlapping or out-of-order clips. Tracks that were already
 * broken before the op (an old or hand-edited file) are not held against it.
 */
function guardTracks(before: Project, draft: P): void {
  const was = new Map(before.tracks.map((t) => [t.id, t]))
  const media = new Map(draft.media.map((m) => [m.id, m as MediaAsset]))
  for (const t of draft.tracks) {
    const problems = trackProblems(t as Track, media)
    if (problems.length === 0) continue
    const old = was.get(t.id)
    if (old && trackProblems(old, media).length > 0) continue
    throw new EditError(problems[0]!)
  }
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
      if (op.trackIds && tracks.length && tracks.every((t) => t.locked))
        throw new EditError(
          op.trackIds.length > 1 ? 'those tracks are locked' : `track ${tracks[0]!.name} is locked`,
        )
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
      if (target.locked) throw new EditError(`track ${target.name} is locked`)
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
        // The content stays where it was on the timeline, so its animation does too.
        writeKeyframes(
          c,
          delta > 0 ? sliceKeyframes(c.keyframes, delta, c.duration) : shiftKeyframes(c.keyframes, -delta),
        )
        c.start = op.start
        c.duration = c.duration - delta
      }
      if (op.sourceIn !== undefined && c.type === 'media') c.sourceIn = op.sourceIn
      if (op.duration !== undefined) {
        if (op.duration < c.duration) writeKeyframes(c, sliceKeyframes(c.keyframes, 0, op.duration))
        c.duration = op.duration
      }
      if (c.duration <= EPS) throw new EditError('trim leaves nothing')
      sortClips(hit.track)
      return
    }
    case 'setClipProps': {
      const hit = mustFind(p, op.clipId)
      const c = hit.clip
      return setClipProps(c, op, (speed) => {
        if (c.type === 'media') changeSpeed(p, hit.track, c, speed)
      })
    }
    case 'setTrackProps':
      return setTrackProps(p, op)
    case 'setKeyframes':
      return setKeyframes(mustFind(p, op.clipId).clip, op)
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
      const track = p.tracks.find((t) => t.kind === 'text') ?? insertTrack(p, 'text', 'Text')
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
      if (op.style) Object.assign(c.style, definedOnly(op.style))
      return
    }
    case 'setAspect': {
      p.settings.aspect = op.aspect
      if (op.aspect !== 'custom') Object.assign(p.settings, ASPECT_SIZES[op.aspect])
      return
    }
    case 'insertMedia':
      return insertMedia(p, op)
    case 'addMusic':
      return addMusic(p, op)
    case 'addVoiceover':
      throw new EditError(
        "the voiceover hasn't been generated yet: turn it into speech and use resolveVoiceover before applying",
      )
    case 'setCaptions':
      return setCaptions(p, op)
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
  if (hit.track.locked) throw new EditError(`track ${hit.track.name} is locked`)
  return hit
}

/**
 * Remove [sourceStart, sourceEnd) of a media file from the main track, closing the gap there. Other
 * unlocked tracks follow the same time map (see `followRemoval`): later clips move left, clips that
 * span the cut get shorter, clips that sat only on the removed footage go.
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
    for (const t of p.tracks) if (t !== main) followRemoval(t, r.start, r.end)
  }
}

/** Slowest and fastest playback speed the editor offers. */
export const SPEED_MIN = 0.5
export const SPEED_MAX = 2

/**
 * Play a media clip faster or slower. It keeps the same footage, so its length changes; later clips
 * on its track move to close or open the gap. When the clip is on the main track, the other tracks
 * follow (see `followRetime`), so a cutaway over a moment stays over that moment. Keyframes and
 * effects stretch with the footage.
 */
function changeSpeed(p: P, track: Draft<Track>, c: Draft<MediaClip>, speed: number): void {
  if (speed < SPEED_MIN - EPS || speed > SPEED_MAX + EPS)
    throw new EditError(`speed must be between ${SPEED_MIN}x and ${SPEED_MAX}x`)
  const factor = c.speed / speed
  if (Math.abs(factor - 1) < EPS) return
  const oldEnd = clipEnd(c)
  const oldDuration = c.duration
  c.speed = speed
  c.duration = oldDuration * factor
  writeKeyframes(c, scaleKeyframes(c.keyframes, factor))
  c.effects = c.effects.map((e) => ({ ...e, offset: e.offset * factor, duration: e.duration * factor }))
  c.fadeIn = Math.min(c.fadeIn, c.duration)
  c.fadeOut = Math.min(c.fadeOut, c.duration)
  const delta = c.duration - oldDuration
  for (const other of track.clips) if (other !== c && other.start >= oldEnd - EPS) other.start += delta
  sortClips(track)
  if (!track.main) return
  const media = new Map(p.media.map((m) => [m.id, m as MediaAsset]))
  for (const t of p.tracks) if (t !== track) followRetime(t, c.start, oldEnd, factor, media)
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
