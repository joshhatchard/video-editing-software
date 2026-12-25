import type { Effect, MediaClip } from '@shared/schema'
import type { DrawContext, EffectRegistry, EffectRenderer, LayerPainter } from './types'
import { aroundPoint } from './media'
import { paintGlitched } from './glitch'
import {
  addFilter,
  clamp,
  easeInOutCubic,
  easeOutCubic,
  easeOutQuad,
  frameIndex,
  hashString,
  snoise,
} from './math'

/** Pixel scale relative to a 1080-wide reel, so blur radii and shake distances look the same at any size. */
export const unit = (dc: DrawContext): number => Math.min(dc.width, dc.height) / 1080

const num = (e: Effect, key: string, fallback: number): number => {
  const v = e.params[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}
const str = (e: Effect, key: string, fallback: string): string => {
  const v = e.params[key]
  return typeof v === 'string' ? v : fallback
}

const centre = (dc: DrawContext, clip: MediaClip): [number, number] => [
  clip.transform.x * dc.width,
  clip.transform.y * dc.height,
]

/** Quick scale-in to a peak in the first 15% of the window, then an eased settle back to normal. */
export function zoomPunchAmount(p: number): number {
  const peak = 0.15
  return p < peak ? easeOutCubic(p / peak) : 1 - easeInOutCubic((p - peak) / (1 - peak))
}

/** Camera shake offsets for one frame: ±4% of the short side and ±2.5° at full intensity, decaying across the window. */
export function shakeOffset(
  dc: DrawContext,
  seed: number,
  amount: number,
): { dx: number; dy: number; rotate: number } {
  if (amount <= 0) return { dx: 0, dy: 0, rotate: 0 }
  const f = frameIndex(dc.time, dc.project.settings.fps)
  const reach = amount * 0.04 * Math.min(dc.width, dc.height)
  return {
    dx: snoise(seed, f, 1) * reach,
    dy: snoise(seed, f, 2) * reach,
    rotate: ((snoise(seed, f, 3) * 2.5 * Math.PI) / 180) * amount,
  }
}

const zoomPunch: EffectRenderer = (dc, paint, effect, progress, clip) => {
  const scale = 1 + effect.intensity * 0.35 * zoomPunchAmount(progress)
  const [cx, cy] = centre(dc, clip)
  aroundPoint(dc.ctx, cx, cy, { scale }, () => paint(dc))
}

const shake: EffectRenderer = (dc, paint, effect, progress, clip) => {
  const amount = effect.intensity * (1 - easeOutQuad(progress))
  const { dx, dy, rotate } = shakeOffset(dc, hashString(effect.id), amount)
  const [cx, cy] = centre(dc, clip)
  // Zoom in slightly so the moving frame doesn't reveal its edges.
  aroundPoint(dc.ctx, cx, cy, { dx, dy, rotate, scale: 1 + amount * 0.2 }, () => paint(dc))
}

/** White (or params.color) wash over the clip that peaks at the start of the window and fades out. */
export function flashAlpha(progress: number, intensity: number): number {
  return clamp(Math.pow(1 - progress, 2) * (0.4 + 0.6 * intensity))
}

const flash: EffectRenderer = (dc, paint, effect, progress) => {
  paint(dc)
  const a = flashAlpha(progress, effect.intensity)
  if (a <= 0) return
  const { ctx } = dc
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha *= a
  ctx.fillStyle = str(effect, 'color', '#ffffff')
  ctx.fillRect(0, 0, dc.width, dc.height)
  ctx.restore()
}

const glitch: EffectRenderer = (dc, paint, effect, progress) => {
  // Bursty: strong for a few frames, then quiet, so it reads as glitching rather than a constant tint.
  const seed = hashString(effect.id)
  const f = frameIndex(dc.time, dc.project.settings.fps)
  const burst = Math.abs(snoise(seed, Math.floor(f / 2), 7)) > 0.35 ? 1 : 0.25
  const env = Math.sin(Math.PI * clamp(progress)) * 0.5 + 0.5
  paintGlitched(dc, paint, effect.intensity * burst * env, seed, f)
}

const withFilter =
  (filter: (dc: DrawContext, effect: Effect, progress: number) => string): EffectRenderer =>
  (dc, paint, effect, progress) => {
    const { ctx } = dc
    ctx.save()
    ctx.filter = addFilter(ctx.filter, filter(dc, effect, progress))
    paint(dc)
    ctx.restore()
  }

const blur = withFilter((dc, e) => `blur(${(num(e, 'radius', e.intensity * 24) * unit(dc)).toFixed(2)}px)`)

const slowZoom: EffectRenderer = (dc, paint, effect, progress, clip) => {
  const scale = 1 + effect.intensity * 0.2 * clamp(progress)
  const [cx, cy] = centre(dc, clip)
  aroundPoint(dc.ctx, cx, cy, { scale }, () => paint(dc))
}

const colorAdjust = withFilter(
  (_dc, e) =>
    `brightness(${num(e, 'brightness', 1)}) contrast(${num(e, 'contrast', 1)}) saturate(${num(e, 'saturation', 1)})` +
    (num(e, 'hue', 0) ? ` hue-rotate(${num(e, 'hue', 0)}deg)` : ''),
)

const blackAndWhite = withFilter(
  (_dc, e) => `grayscale(${clamp(num(e, 'amount', 1))}) contrast(${(1 + 0.25 * e.intensity).toFixed(3)})`,
)

export const EFFECTS: EffectRegistry = {
  zoomPunch,
  shake,
  flash,
  glitch,
  blur,
  slowZoom,
  colorAdjust,
  blackAndWhite,
}

/** Progress 0..1 of an effect at timeline `time`, or null when the effect isn't running. */
export function effectProgress(clip: MediaClip, effect: Effect, time: number): number | null {
  const start = clip.start + effect.offset
  if (time < start || time >= start + effect.duration) return null
  return clamp((time - start) / effect.duration)
}

/** Wrap a clip painter with every effect running at `time`, first effect innermost. */
export function withEffects(paint: LayerPainter, clip: MediaClip, time: number): LayerPainter {
  let out = paint
  for (const effect of clip.effects) {
    const p = effectProgress(clip, effect, time)
    if (p === null) continue
    const inner = out
    const render = EFFECTS[effect.type]
    out = (dc) => render(dc, inner, effect, p, clip)
  }
  return out
}
