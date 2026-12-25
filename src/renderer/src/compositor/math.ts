/** Small pure helpers shared by the compositor. Everything here is deterministic (no Math.random, no clocks). */

export const clamp = (v: number, lo = 0, hi = 1): number => (v < lo ? lo : v > hi ? hi : v)
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t

export const easeInQuad = (t: number): number => t * t
export const easeOutQuad = (t: number): number => 1 - (1 - t) * (1 - t)
export const easeInCubic = (t: number): number => t * t * t
export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3)
export const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
/** Overshoots past 1 then settles: the "pop" feel. */
export const easeOutBack = (t: number, s = 1.70158): number =>
  1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2)

/** Lands with a few decaying bounces (Penner's easeOutBounce). */
export function easeOutBounce(t: number): number {
  const n = 7.5625
  const d = 2.75
  if (t < 1 / d) return n * t * t
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375
  return n * (t -= 2.625 / d) * t + 0.984375
}

/** 0 at the edges, 1 in the middle of the window. */
export const bell = (t: number): number => Math.sin(Math.PI * clamp(t))

/** 32-bit FNV-1a hash of a string. Used to seed noise per effect/transition so two shakes don't move alike. */
export function hashString(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** Deterministic pseudo-random in [0, 1) from integer inputs (mulberry32-style mix). */
export function noise(seed: number, n: number, k = 0): number {
  let t = (seed ^ Math.imul(n | 0, 0x9e3779b1) ^ Math.imul(k | 0, 0x85ebca6b)) >>> 0
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

/** Signed variant in [-1, 1). */
export const snoise = (seed: number, n: number, k = 0): number => noise(seed, n, k) * 2 - 1

/**
 * Frame index for a timeline time. Jittery effects (shake, glitch) change once per frame, keyed on this,
 * so preview and export produce the same offsets for the same frame.
 */
export const frameIndex = (time: number, fps: number): number => Math.floor(time * fps + 1e-6)

/** Combine two CSS filter strings (canvas `ctx.filter`), treating 'none'/'' as empty. */
export function addFilter(current: string | undefined, extra: string): string {
  const base = current && current !== 'none' ? current : ''
  return base ? `${base} ${extra}` : extra
}

/** Linear fade-in/out envelope at `local` seconds into a clip of `duration` seconds (0..1). */
export function fadeGain(local: number, duration: number, fadeIn: number, fadeOut: number): number {
  let g = 1
  if (fadeIn > 0) g *= clamp(local / fadeIn)
  if (fadeOut > 0) g *= clamp((duration - local) / fadeOut)
  return g
}
