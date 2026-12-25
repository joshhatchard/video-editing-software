import type { Draft } from 'immer'
import type { Clip, EditOp, Project, Track } from '../schema'
import { EditError } from './errors'

type P = Draft<Project>
type Op<K extends EditOp['op']> = Extract<EditOp, { op: K }>

const MEDIA_ONLY = ['speed', 'volume', 'fadeIn', 'fadeOut', 'fit', 'ducking'] as const
const TEXT_ONLY = ['animationIn', 'animationOut'] as const

/**
 * Change a clip's settings. Fields that don't apply to the clip's kind (speed/volume/fades/fit/
 * ducking on text, animations on media) make the whole op fail, so nothing is half-applied.
 * `transform` changes only the fields it names. Speed is applied by `applySpeed`, which the caller
 * supplies, because a speed change moves other clips.
 */
export function setClipProps(
  clip: Draft<Clip>,
  op: Op<'setClipProps'>,
  applySpeed: (speed: number) => void,
): void {
  const given = (k: keyof Op<'setClipProps'>) => op[k] !== undefined
  const wrong = clip.type === 'media' ? TEXT_ONLY.filter(given) : MEDIA_ONLY.filter(given)
  if (wrong.length)
    throw new EditError(
      `${wrong.join(', ')} ${wrong.length > 1 ? "don't" : "doesn't"} apply to ${clip.type === 'media' ? 'media' : 'text'} clips`,
    )
  if (op.transform) {
    const t = op.transform
    if (t.scale !== undefined && !(t.scale > 0)) throw new EditError('scale must be above 0')
    if (t.opacity !== undefined && (t.opacity < 0 || t.opacity > 1))
      throw new EditError('opacity must be between 0 and 1')
  }

  if (op.label !== undefined) clip.label = op.label
  if (op.transform) clip.transform = { ...clip.transform, ...definedOnly(op.transform) }
  if (clip.type === 'text') {
    if (op.animationIn !== undefined) clip.animationIn = op.animationIn
    if (op.animationOut !== undefined) clip.animationOut = op.animationOut
    return
  }
  if (op.speed !== undefined) applySpeed(op.speed)
  if (op.volume !== undefined) clip.volume = op.volume
  if (op.fadeIn !== undefined) clip.fadeIn = Math.min(op.fadeIn, clip.duration)
  if (op.fadeOut !== undefined) clip.fadeOut = Math.min(op.fadeOut, clip.duration)
  if (op.fit !== undefined) clip.fit = op.fit
  if (op.ducking !== undefined) clip.ducking = op.ducking
}

/** Copy of `o` without keys whose value is undefined, so a patch never blanks a field. */
export function definedOnly<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>
}

/**
 * Rename a track, mute/hide/lock it or set its level. A locked track keeps its clips exactly as they
 * are: edits aimed at its clips fail, and ripples from other tracks pass it by. Unlocking is always
 * allowed.
 */
export function setTrackProps(p: P, op: Op<'setTrackProps'>): void {
  const track = p.tracks.find((t) => t.id === op.trackId) as Draft<Track> | undefined
  if (!track) throw new EditError(`track ${op.trackId} not found`)
  if (op.name !== undefined) {
    const name = op.name.trim()
    if (!name) throw new EditError('track name is empty')
    track.name = name
  }
  if (op.muted !== undefined) track.muted = op.muted
  if (op.hidden !== undefined) track.hidden = op.hidden
  if (op.locked !== undefined) track.locked = op.locked
  if (op.volume !== undefined) {
    if (op.volume < 0 || op.volume > 4) throw new EditError('track volume must be between 0 and 4')
    track.volume = op.volume
  }
}
