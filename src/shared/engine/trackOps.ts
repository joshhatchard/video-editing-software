import { current, isDraft, type Draft } from 'immer'
import type { Clip, MediaAsset, Track } from '../schema'
import { EditError } from './errors'
import { newId } from './ids'
import { sliceKeyframes, writeKeyframes } from './keyframes'
import { EPS, clipEnd, shiftAfter, sortClips, sourceOut } from './timeline'

type T = Draft<Track>

/** Split a clip into two at timeline time `at`. Returns the right-hand piece. */
export function splitAt(track: T, clip: Draft<Clip>, at: number): Draft<Clip> {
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
  writeKeyframes(right, sliceKeyframes(clip.keyframes, leftDur, clip.duration))
  writeKeyframes(clip, sliceKeyframes(clip.keyframes, 0, leftDur))
  clip.duration = leftDur
  track.clips.push(right)
  sortClips(track)
  return right
}

/** Remove timeline range [start, end) from a track, optionally closing the gap. */
export function cutTrackRange(track: T, start: number, end: number, ripple: boolean): void {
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
      writeKeyframes(c, sliceKeyframes(c.keyframes, 0, start - c.start))
      c.duration = start - c.start
    } else {
      trimLeft(c, end - c.start)
    }
  }
  if (ripple) shiftAfter(track, end, -(end - start))
  sortClips(track)
}

export function trimLeft(c: Draft<Clip>, amount: number): void {
  writeKeyframes(c, sliceKeyframes(c.keyframes, amount, c.duration))
  c.start += amount
  c.duration -= amount
  if (c.type === 'media') {
    c.sourceIn += amount * c.speed
    c.effects = c.effects
      .map((e) => ({ ...e, offset: e.offset - amount }))
      .filter((e) => e.offset + e.duration > 0)
  }
}

/** Shorten a clip from its end, dropping effects that no longer fit and capping the fade-out. */
function setDuration(c: Draft<Clip>, duration: number): void {
  if (duration < c.duration) writeKeyframes(c, sliceKeyframes(c.keyframes, 0, duration))
  c.duration = duration
  if (c.type !== 'media') return
  c.effects = c.effects
    .filter((e) => e.offset < duration - EPS)
    .map((e) => ({ ...e, duration: Math.min(e.duration, duration - e.offset) }))
  c.fadeIn = Math.min(c.fadeIn, duration)
  c.fadeOut = Math.min(c.fadeOut, duration)
}

/**
 * Follow a ripple removal of timeline range [start, end) on a track that is NOT the one being cut
 * (cutaways, text, music when footage is cut). Every clip edge moves through the same time map
 * (before the cut: unchanged; inside: snaps to `start`; after: moves left by the cut length), so
 * clips stay in order and never overlap. Clips keep their own content from the beginning and lose
 * time at the end, so music and a headline that span the cut simply get shorter. Clips that sat
 * entirely inside the removed range are deleted.
 */
export function followRemoval(track: T, start: number, end: number): void {
  if (track.locked || end <= start + EPS) return
  const len = end - start
  const map = (t: number) => (t <= start ? t : t >= end ? t - len : start)
  for (const c of [...track.clips]) {
    const s = map(c.start)
    const e = map(clipEnd(c))
    if (e - s <= EPS) {
      track.clips.splice(track.clips.indexOf(c), 1)
      continue
    }
    c.start = s
    if (Math.abs(e - s - c.duration) > EPS) setDuration(c, e - s)
  }
  sortClips(track)
}

/**
 * Follow a ripple insert of `length` seconds at timeline time `at` on a track that is NOT the one
 * receiving the insert. Clips at or after `at` move right. A clip spanning `at` stays put, except
 * text (a headline keeps covering the whole reel) and audio-track media whose file has enough left
 * to play on (music), which grow by `length`.
 */
export function followInsert(
  track: T,
  at: number,
  length: number,
  media: ReadonlyMap<string, MediaAsset>,
): void {
  if (track.locked) return
  for (const c of track.clips) {
    if (c.start >= at - EPS) {
      c.start += length
      continue
    }
    if (clipEnd(c) <= at + EPS) continue
    if (c.type === 'text') c.duration += length
    else if (track.kind === 'audio') {
      const asset = media.get(c.mediaId)
      const fits =
        asset && (asset.kind === 'image' || sourceOut(c) + length * c.speed <= asset.duration + EPS)
      if (fits) c.duration += length
    }
  }
  sortClips(track)
}

/**
 * Follow a speed change of the main-track clip that spanned [start, oldEnd) and now ends at
 * `start + (oldEnd - start) * factor`. Clip edges inside that span scale with the footage, edges
 * after it move by the change in length, so clips stay in order and never overlap. Media clips keep
 * their own playback speed: one that would need more of its file than exists ends early instead.
 */
export function followRetime(
  track: T,
  start: number,
  oldEnd: number,
  factor: number,
  media: ReadonlyMap<string, MediaAsset>,
): void {
  if (track.locked) return
  const delta = (oldEnd - start) * (factor - 1)
  const map = (t: number) => (t <= start ? t : t >= oldEnd ? t + delta : start + (t - start) * factor)
  for (const c of [...track.clips]) {
    const s = map(c.start)
    let e = map(clipEnd(c))
    if (c.type === 'media') {
      const asset = media.get(c.mediaId)
      if (asset && asset.kind !== 'image') e = Math.min(e, s + (asset.duration - c.sourceIn) / c.speed)
    }
    if (e - s <= EPS) {
      track.clips.splice(track.clips.indexOf(c), 1)
      continue
    }
    c.start = s
    if (Math.abs(e - s - c.duration) > EPS) setDuration(c, e - s)
  }
  sortClips(track)
}
