import { produce, type Draft } from 'immer'
import {
  DEFAULT_TRANSFORM,
  type EditOp,
  type MediaAsset,
  type MediaClip,
  type Project,
  type Track,
} from '../schema'
import { EditError } from './errors'
import { newId } from './ids'
import { audioTrackFor, overlayTrackFor } from './placement'
import { EPS, clipEnd, mainTrack, projectDuration, sortClips } from './timeline'
import { followInsert, splitAt } from './trackOps'

type P = Draft<Project>
type Op<K extends EditOp['op']> = Extract<EditOp, { op: K }>

/** How long a still image stays on screen when the op gives no duration. */
export const DEFAULT_IMAGE_SECONDS = 2
/** Most music pieces one addMusic may lay down when looping a short file. */
const MAX_MUSIC_LOOPS = 200

/** Find the asset an op refers to: by media id, or by the library item it was imported from. */
export function resolveAsset(
  p: Project | P,
  mediaId: string | undefined,
  libraryItemId: string | undefined,
): MediaAsset {
  if (mediaId) {
    const asset = p.media.find((m) => m.id === mediaId)
    if (!asset) throw new EditError(`media ${mediaId} not found`)
    return asset as MediaAsset
  }
  if (libraryItemId) {
    const asset = p.media.find((m) => m.libraryItemId === libraryItemId)
    if (!asset)
      throw new EditError(
        `library item ${libraryItemId} is not in the project yet (resolve it to media first)`,
      )
    return asset as MediaAsset
  }
  throw new EditError('give a mediaId or libraryItemId')
}

function mediaClip(
  asset: MediaAsset,
  over: Partial<MediaClip> & Pick<MediaClip, 'start' | 'duration'>,
): MediaClip {
  return {
    id: newId('clip'),
    type: 'media',
    mediaId: asset.id,
    sourceIn: 0,
    speed: 1,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    fit: 'cover',
    transform: { ...DEFAULT_TRANSFORM },
    effects: [],
    ducking: asset.role === 'voiceover',
    label: asset.name,
    ...over,
  }
}

/**
 * Place a media asset on the timeline.
 * - `overlay` (default): a video track above the main one, for meme cutaways and b-roll.
 * - `main`: an insert edit into the main footage track. A clip under `start` is split, and
 *   everything after `start` on every unlocked track moves right to make room.
 * - `audio`: an audio track chosen by the asset's role (voiceover, music, other).
 * Audio files always go to an audio track. `muteOriginal` silences the inserted clip's own sound.
 * The duration defaults to the rest of the file and never runs past its end; stills default to
 * DEFAULT_IMAGE_SECONDS.
 */
export function insertMedia(p: P, op: Op<'insertMedia'>): void {
  const asset = resolveAsset(p, op.mediaId, op.libraryItemId)
  const placement = asset.kind === 'audio' ? 'audio' : (op.placement ?? 'overlay')
  let sourceIn = op.sourceIn ?? 0
  let duration: number
  if (asset.kind === 'image') {
    if (placement === 'audio') throw new EditError(`${asset.name} is a picture and has no sound`)
    sourceIn = 0
    duration = op.duration ?? DEFAULT_IMAGE_SECONDS
  } else {
    const available = asset.duration - sourceIn
    if (available <= EPS) throw new EditError(`sourceIn is past the end of ${asset.name}`)
    duration = Math.min(op.duration ?? available, available)
  }
  if (placement === 'audio' && !asset.hasAudio) throw new EditError(`${asset.name} has no sound`)

  const clip = mediaClip(asset, {
    start: op.start,
    duration,
    sourceIn,
    volume: op.muteOriginal ? 0 : 1,
  })

  if (placement === 'overlay') {
    const track = overlayTrackFor(p, clip.start, clipEnd(clip))
    track.clips.push(clip)
    sortClips(track)
    return
  }
  if (placement === 'audio') {
    const track = audioTrackFor(p, asset.role, clip.start, clipEnd(clip))
    track.clips.push(clip)
    sortClips(track)
    return
  }
  insertIntoMain(p, clip)
}

function insertIntoMain(p: P, clip: MediaClip): void {
  const main = mainTrack(p as Project) as Draft<Track> | undefined
  if (!main) throw new EditError('project has no main track')
  if (main.locked) throw new EditError('the main track is locked')
  const at = clip.start
  const under = main.clips.find((c) => c.start < at - EPS && clipEnd(c) > at + EPS)
  if (under) splitAt(main, under, at)
  for (const c of main.clips) if (c.start >= at - EPS) c.start += clip.duration
  const media = new Map(p.media.map((m) => [m.id, m as MediaAsset]))
  for (const t of p.tracks) if (t !== main) followInsert(t, at, clip.duration, media)
  main.clips.push(clip)
  sortClips(main)
}

/** End of the picture: the last video or text clip. Music fills up to here by default. */
export function pictureEnd(p: Project | P): number {
  let end = 0
  for (const t of p.tracks) if (t.kind !== 'audio') for (const c of t.clips) end = Math.max(end, clipEnd(c))
  return end > 0 ? end : projectDuration(p as Project)
}

/**
 * Background music. Covers from `start` to the end of the picture (or `duration`), looping the file
 * if it is shorter, with a gentle fade-out at the end. Lands on the music track, or a new one if
 * that is busy. With `duckUnderSpeech` the main footage clips are marked `ducking`, so the mix
 * lowers other audio (the music) while the speaker talks.
 */
export function addMusic(p: P, op: Op<'addMusic'>): void {
  const asset = resolveAsset(p, op.mediaId, op.libraryItemId)
  if (asset.kind === 'image' || !asset.hasAudio || asset.duration <= EPS)
    throw new EditError(`${asset.name} has no sound to use as music`)
  const start = op.start ?? 0
  const total = op.duration ?? pictureEnd(p) - start
  if (total <= EPS) throw new EditError('nothing to put music under yet: add footage or give a duration')
  if (total / asset.duration > MAX_MUSIC_LOOPS)
    throw new EditError(`${asset.name} is too short to loop that long`)

  const pieces: MediaClip[] = []
  let cursor = start
  let left = total
  while (left > EPS) {
    const len = Math.min(asset.duration, left)
    pieces.push(
      mediaClip(asset, {
        start: cursor,
        duration: len,
        volume: op.volume ?? 0.25,
        ducking: false,
        label: pieces.length ? `${asset.name} (loop ${pieces.length + 1})` : asset.name,
      }),
    )
    cursor += len
    left -= len
  }
  const last = pieces[pieces.length - 1]!
  last.fadeOut = Math.min(1.5, last.duration / 2)

  const track = audioTrackFor(p, 'music', start, start + total)
  track.clips.push(...pieces)
  sortClips(track)

  if (op.duckUnderSpeech ?? true) {
    const main = mainTrack(p as Project) as Draft<Track> | undefined
    for (const c of main?.clips ?? []) if (c.type === 'media') c.ducking = true
  }
}

/**
 * `addVoiceover` carries text, and the speech file only exists after text-to-speech runs outside the
 * engine. The resolver generates the file, adds it to the project as a `voiceover` asset (see
 * `addMediaAssets`) and swaps the op for the one this returns, which places it on the voiceover
 * track with ducking on.
 */
export function resolveVoiceover(op: Op<'addVoiceover'>, mediaId: string): Op<'insertMedia'> {
  return {
    op: 'insertMedia',
    mediaId,
    start: op.start,
    sourceIn: 0,
    placement: 'audio',
    muteOriginal: false,
    ...(op.reason ? { reason: op.reason } : {}),
  }
}

/** Add (or replace, by id) media assets. Pure; lets a resolver add assets and apply ops as one undo step. */
export function addMediaAssets(project: Project, assets: MediaAsset[]): Project {
  if (assets.length === 0) return project
  return produce(project, (draft) => {
    for (const a of assets) {
      const i = draft.media.findIndex((m) => m.id === a.id)
      if (i >= 0) draft.media[i] = a
      else draft.media.push(a)
    }
  })
}
