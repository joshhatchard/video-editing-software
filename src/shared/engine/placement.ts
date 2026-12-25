import type { Draft } from 'immer'
import type { Clip, MediaAsset, MediaRole, Project, Track, TrackKind } from '../schema'
import { newId } from './ids'
import { EPS, clipEnd, sortClips, sourceOut } from './timeline'

type P = Draft<Project>
type T = Draft<Track>

/** True if nothing on the track overlaps [start, end). Locked tracks are never free. */
export function isFree(t: Track | T, start: number, end: number, ignoreId?: string): boolean {
  if (t.locked) return false
  return !t.clips.some((c) => c.id !== ignoreId && c.start < end - EPS && clipEnd(c) > start + EPS)
}

function makeTrack(kind: TrackKind, name: string): Track {
  return {
    id: newId('trk'),
    kind,
    name,
    main: false,
    muted: false,
    hidden: false,
    locked: false,
    volume: 1,
    clips: [],
  }
}

/** Append a track at the top of the stack (drawn above everything). */
export function pushTrack(p: P, t: Pick<Track, 'kind' | 'name'>): T {
  p.tracks.push(makeTrack(t.kind, t.name))
  return p.tracks[p.tracks.length - 1]!
}

/**
 * Add a track where it belongs in the draw order: a new video track goes right above the last
 * video track (so cutaways sit over the footage but under text); audio and text go at the end of
 * their kind, or at the top if there is none yet.
 */
export function insertTrack(p: P, kind: TrackKind, name: string): T {
  let at = -1
  p.tracks.forEach((t, i) => {
    if (t.kind === kind) at = i
  })
  const track = makeTrack(kind, name)
  if (at < 0) {
    p.tracks.push(track)
    return p.tracks[p.tracks.length - 1]!
  }
  p.tracks.splice(at + 1, 0, track)
  return p.tracks[at + 1]!
}

/** Put a clip on `preferred` if free at that time, else on another track of the same kind, else a new one. */
export function placeOnFreeTrack(p: P, preferred: T, clip: Clip): T {
  const end = clipEnd(clip)
  const track = isFree(preferred, clip.start, end)
    ? preferred
    : (p.tracks.find((t) => t.kind === preferred.kind && !t.main && isFree(t, clip.start, end)) ??
      insertTrack(p, preferred.kind, preferred.name))
  track.clips.push(clip)
  sortClips(track)
  return track
}

/** Video track above the main one that is free over [start, end), or a new "Cutaways" track. */
export function overlayTrackFor(p: P, start: number, end: number): T {
  const mainIndex = p.tracks.findIndex((t) => t.main)
  const found = p.tracks.find(
    (t, i) => t.kind === 'video' && !t.main && i > mainIndex && isFree(t, start, end),
  )
  return found ?? insertTrack(p, 'video', 'Cutaways')
}

const ROLE_TRACK_NAME: Partial<Record<MediaRole, RegExp>> = {
  voiceover: /voice/i,
  music: /music/i,
}
const ROLE_NEW_NAME: Partial<Record<MediaRole, string>> = {
  voiceover: 'Voiceover',
  music: 'Music',
  sfx: 'Sound effects',
}

/**
 * Audio track for a clip of the given role that is free over [start, end).
 * Voiceover and music prefer the tracks named for them; other audio avoids those two.
 */
export function audioTrackFor(p: P, role: MediaRole, start: number, end: number): T {
  const audio = p.tracks.filter((t) => t.kind === 'audio')
  const named = ROLE_TRACK_NAME[role]
  const reserved = (t: T) => /voice|music/i.test(t.name)
  const candidates = named
    ? [...audio.filter((t) => named.test(t.name)), ...audio.filter((t) => !reserved(t))]
    : audio.filter((t) => !reserved(t))
  const found = candidates.find((t) => isFree(t, start, end))
  return found ?? insertTrack(p, 'audio', ROLE_NEW_NAME[role] ?? 'Audio')
}

/**
 * What is wrong with a track: clips out of order, overlapping or with no length, and, when `media`
 * is given, media clips that start before their file or play past its end. Engine functions must
 * never create any of these.
 */
export function trackProblems(t: Track, media?: ReadonlyMap<string, MediaAsset>): string[] {
  const problems: string[] = []
  for (let i = 0; i < t.clips.length; i++) {
    const c = t.clips[i]!
    if (!(c.duration > EPS)) problems.push(`clip ${c.id} on ${t.name} has no length`)
    const asset = media && c.type === 'media' ? media.get(c.mediaId) : undefined
    if (c.type === 'media' && asset && asset.kind !== 'image') {
      if (c.sourceIn < -EPS) problems.push(`clip ${c.id} starts before its source`)
      if (sourceOut(c) > asset.duration + 1e-3)
        problems.push(`clip ${c.id} plays past the end of ${asset.name}`)
    }
    const prev = t.clips[i - 1]
    if (!prev) continue
    if (c.start < prev.start - EPS) problems.push(`clips on ${t.name} are out of order at ${c.id}`)
    if (clipEnd(prev) > c.start + EPS) problems.push(`clip ${c.id} overlaps ${prev.id} on ${t.name}`)
  }
  return problems
}
