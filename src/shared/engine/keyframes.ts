import type { Draft } from 'immer'
import type { Clip, EditOp, Easing, Keyframe, KeyframeProperty, Keyframes, Transform } from '../schema'
import { EditError } from './errors'
import { EPS } from './timeline'

export const KEYFRAME_PROPERTIES: readonly KeyframeProperty[] = ['x', 'y', 'scale', 'rotation', 'opacity']
/** Most keyframes one property may hold. */
export const MAX_KEYFRAMES = 64

/** Eased progress 0..1 for a move that is `u` (0..1) of the way between two keyframes. */
export function ease(easing: Easing, u: number): number {
  const x = Math.min(1, Math.max(0, u))
  switch (easing) {
    case 'linear':
      return x
    case 'easeIn':
      return x * x * x
    case 'easeOut':
      return 1 - (1 - x) ** 3
    case 'easeInOut':
      return x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2
    case 'hold':
      return x >= 1 ? 1 : 0
  }
}

/** Value of a sorted keyframe list at clip time `t`. Holds the first value before it and the last after. */
export function valueAt(keys: readonly Keyframe[], t: number): number {
  const first = keys[0]
  if (!first) throw new Error('valueAt needs at least one keyframe')
  if (t <= first.t) return first.value
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]!
    if (t < b.t) {
      const a = keys[i - 1]!
      const span = b.t - a.t
      return a.value + (b.value - a.value) * ease(a.easing, span > EPS ? (t - a.t) / span : 1)
    }
  }
  return keys[keys.length - 1]!.value
}

/**
 * The clip's transform at TIMELINE time `time`: keyframed properties are evaluated, the rest come
 * from `clip.transform`. Without keyframes this returns `clip.transform` itself. The compositor
 * draws with this; scale stays above zero and opacity within 0..1.
 */
export function transformAt(clip: Clip, time: number): Transform {
  const kf = clip.keyframes
  if (!kf) return clip.transform
  const t = time - clip.start
  let out: Transform | undefined
  for (const prop of KEYFRAME_PROPERTIES) {
    const keys = kf[prop]
    if (!keys?.length) continue
    out ??= { ...clip.transform }
    out[prop] = valueAt(keys, t)
  }
  if (!out) return clip.transform
  out.scale = Math.max(0.01, out.scale)
  out.opacity = Math.min(1, Math.max(0, out.opacity))
  return out
}

function tidy(kf: Keyframes): Keyframes | undefined {
  const out: Keyframes = {}
  for (const prop of KEYFRAME_PROPERTIES) if (kf[prop]?.length) out[prop] = kf[prop]
  return Object.keys(out).length ? out : undefined
}

/**
 * The part of a clip's animation between clip times `from` and `to`, re-based so `from` is 0. Used
 * when a clip is split or trimmed, so the motion that stays on screen looks the same: a keyframe
 * with the in-between value is added at each cut edge where the animation is still moving.
 */
export function sliceKeyframes(kf: Keyframes | undefined, from: number, to: number): Keyframes | undefined {
  if (!kf) return undefined
  const out: Keyframes = {}
  for (const prop of KEYFRAME_PROPERTIES) {
    const keys = kf[prop]
    if (!keys?.length) continue
    const inside = keys
      .filter((k) => k.t > from + EPS && k.t < to - EPS)
      .map((k) => ({ ...k, t: k.t - from }))
    const before = [...keys].reverse().find((k) => k.t <= from + EPS)
    const after = keys.find((k) => k.t >= to - EPS)
    const head: Keyframe[] = before ? [{ t: 0, value: valueAt(keys, from), easing: before.easing }] : []
    const tail: Keyframe[] =
      after && (inside.length || before)
        ? [{ t: to - from, value: valueAt(keys, to), easing: after.easing }]
        : []
    const list = [...head, ...inside, ...tail]
    // A property cut down to a single moment just holds that value.
    out[prop] = list.length ? list : [{ t: 0, value: valueAt(keys, from), easing: 'linear' }]
  }
  return tidy(out)
}

/** Stretch keyframe times by `factor` (a speed change makes the same footage last longer or shorter). */
export function scaleKeyframes(kf: Keyframes | undefined, factor: number): Keyframes | undefined {
  if (!kf || Math.abs(factor - 1) < EPS) return kf
  const out: Keyframes = {}
  for (const prop of KEYFRAME_PROPERTIES) {
    const keys = kf[prop]
    if (keys?.length) out[prop] = keys.map((k) => ({ ...k, t: k.t * factor }))
  }
  return tidy(out)
}

/** Move every keyframe later by `delta` seconds (the clip's start moved earlier and its content stayed put). */
export function shiftKeyframes(kf: Keyframes | undefined, delta: number): Keyframes | undefined {
  if (!kf || Math.abs(delta) < EPS) return kf
  const out: Keyframes = {}
  for (const prop of KEYFRAME_PROPERTIES) {
    const keys = kf[prop]
    if (keys?.length) out[prop] = keys.map((k) => ({ ...k, t: Math.max(0, k.t + delta) }))
  }
  return tidy(out)
}

/** Assign keyframes to a draft clip, dropping the field entirely when nothing is animated. */
export function writeKeyframes(c: Draft<Clip>, kf: Keyframes | undefined): void {
  if (kf) c.keyframes = kf
  else delete c.keyframes
}

const LIMITS: Partial<Record<KeyframeProperty, (v: number) => string | undefined>> = {
  scale: (v) => (v > 0 ? undefined : 'scale must be above 0'),
  opacity: (v) => (v >= 0 && v <= 1 ? undefined : 'opacity must be between 0 and 1'),
}

type SetKeyframesOp = Extract<EditOp, { op: 'setKeyframes' }>

/**
 * Replace the keyframes of each property the op lists ([] makes it static again); other properties
 * keep theirs. Keyframes are sorted; two at the same time, times past the clip's end, more than
 * MAX_KEYFRAMES, or a scale/opacity out of range make the op fail.
 */
export function setKeyframes(clip: Draft<Clip>, op: SetKeyframesOp): void {
  const next: Keyframes = { ...(clip.keyframes ?? {}) }
  let touched = false
  for (const prop of KEYFRAME_PROPERTIES) {
    const given = op.keyframes[prop]
    if (given === undefined) continue
    touched = true
    if (given.length > MAX_KEYFRAMES) throw new EditError(`at most ${MAX_KEYFRAMES} ${prop} keyframes`)
    const keys = given.map((k) => ({ t: k.t, value: k.value, easing: k.easing ?? 'easeInOut' }))
    keys.sort((a, b) => a.t - b.t)
    keys.forEach((k, i) => {
      if (k.t > clip.duration + EPS)
        throw new EditError(`${prop} keyframe at ${k.t}s is past the end of the clip (${clip.duration}s)`)
      if (i > 0 && k.t - keys[i - 1]!.t < EPS) throw new EditError(`two ${prop} keyframes at ${k.t}s`)
      const bad = LIMITS[prop]?.(k.value)
      if (bad) throw new EditError(bad)
    })
    next[prop] = keys
  }
  if (!touched) throw new EditError('no keyframes given')
  writeKeyframes(clip, tidy(next))
}
