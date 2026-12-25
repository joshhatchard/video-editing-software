import type { Transition } from '@shared/schema'
import type { DrawContext, LayerPainter, TransitionRegistry, TransitionRenderer } from './types'
import { aroundPoint } from './media'
import { paintGlitched } from './glitch'
import { shakeOffset, unit } from './effects'
import {
  addFilter,
  bell,
  clamp,
  easeInCubic,
  easeInOutCubic,
  easeOutCubic,
  frameIndex,
  hashString,
} from './math'

const num = (t: Transition, key: string, fallback: number): number => {
  const v = t.params[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}
const str = (t: Transition, key: string, fallback: string): string => {
  const v = t.params[key]
  return typeof v === 'string' ? v : fallback
}

/** 1 at the cut (progress 0.5), falling to 0 at both ends of the window. */
export const atCut = (p: number): number => clamp(1 - Math.abs(p - 0.5) * 2)

function overlay(dc: DrawContext, color: string, alpha: number): void {
  if (alpha <= 0) return
  const { ctx } = dc
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha *= clamp(alpha)
  ctx.fillStyle = color
  ctx.fillRect(0, 0, dc.width, dc.height)
  ctx.restore()
}

function withAlpha(dc: DrawContext, alpha: number, paint: LayerPainter): void {
  dc.ctx.save()
  dc.ctx.globalAlpha *= clamp(alpha)
  paint(dc)
  dc.ctx.restore()
}

function withBlur(dc: DrawContext, px: number, fn: () => void): void {
  if (px < 0.25) return fn()
  dc.ctx.save()
  dc.ctx.filter = addFilter(dc.ctx.filter, `blur(${px.toFixed(2)}px)`)
  fn()
  dc.ctx.restore()
}

/** Hard cut at the midpoint: `from` before it, `to` after. */
const cutAt = (p: number, from: LayerPainter, to: LayerPainter): LayerPainter => (p < 0.5 ? from : to)

const fade: TransitionRenderer = (dc, from, to, p) => {
  from(dc)
  withAlpha(dc, easeInOutCubic(p), to)
}

const dip =
  (color: string): TransitionRenderer =>
  (dc, from, to, p) => {
    cutAt(p, from, to)(dc)
    overlay(dc, color, easeInOutCubic(atCut(p)))
  }

/** The white peaks sharply right on the cut, which hides it. */
const flash: TransitionRenderer = (dc, from, to, p, tr) => {
  cutAt(p, from, to)(dc)
  overlay(dc, str(tr, 'color', '#ffffff'), Math.pow(atCut(p), 1.6) * num(tr, 'intensity', 1))
}

/** Push into A until the cut, land zoomed on B and settle back, with blur peaking at the cut. */
const zoomPunch: TransitionRenderer = (dc, from, to, p, tr) => {
  const depth = num(tr, 'intensity', 1) * 0.6
  const scale = p < 0.5 ? 1 + depth * easeInCubic(p * 2) : 1 + depth * (1 - easeOutCubic((p - 0.5) * 2))
  withBlur(dc, Math.pow(atCut(p), 2) * 14 * unit(dc), () =>
    aroundPoint(dc.ctx, dc.width / 2, dc.height / 2, { scale }, () => cutAt(p, from, to)(dc)),
  )
}

type Dir = 'left' | 'right' | 'up' | 'down'
const direction = (tr: Transition, fallback: Dir): Dir => {
  const d = str(tr, 'direction', fallback)
  return d === 'left' || d === 'right' || d === 'up' || d === 'down' ? d : fallback
}

/** Moves `from` out and `to` in, one frame-width apart, along `dir` (the way the content travels). */
function push(dc: DrawContext, from: LayerPainter, to: LayerPainter, e: number, dir: Dir): void {
  const horizontal = dir === 'left' || dir === 'right'
  const span = horizontal ? dc.width : dc.height
  const sign = dir === 'left' || dir === 'up' ? -1 : 1
  const shift = e * span * sign
  const at = (d: number, paint: LayerPainter) => {
    dc.ctx.save()
    dc.ctx.translate(horizontal ? d : 0, horizontal ? 0 : d)
    paint(dc)
    dc.ctx.restore()
  }
  at(shift, from)
  at(shift - sign * span, to)
}

/** Fast pan with heavy blur at full speed: the classic whip. */
const whip: TransitionRenderer = (dc, from, to, p, tr) => {
  const e = easeInOutCubic(p)
  withBlur(dc, Math.pow(bell(p), 2) * 36 * unit(dc), () => push(dc, from, to, e, direction(tr, 'left')))
}

const slide: TransitionRenderer = (dc, from, to, p, tr) =>
  push(dc, from, to, easeInOutCubic(p), direction(tr, 'left'))

/** Hard cut hidden inside a burst of camera shake. */
const shake: TransitionRenderer = (dc, from, to, p, tr) => {
  const amount = num(tr, 'intensity', 0.8) * atCut(p)
  const { dx, dy, rotate } = shakeOffset(dc, hashString(tr.id), amount)
  aroundPoint(dc.ctx, dc.width / 2, dc.height / 2, { dx, dy, rotate, scale: 1 + amount * 0.2 }, () =>
    cutAt(p, from, to)(dc),
  )
}

/** Glitch burst around the cut; for the frames right at the cut it flickers between the two clips. */
const glitch: TransitionRenderer = (dc, from, to, p, tr) => {
  const seed = hashString(tr.id)
  const f = frameIndex(dc.time, dc.project.settings.fps)
  const near = Math.abs(p - 0.5) < 0.15
  const paint = near ? (f % 2 === 0 ? from : to) : cutAt(p, from, to)
  paintGlitched(dc, paint, num(tr, 'intensity', 0.9) * (0.3 + 0.7 * atCut(p)), seed, f)
}

export const TRANSITIONS: TransitionRegistry = {
  fade,
  dipToBlack: dip('#000000'),
  dipToWhite: dip('#ffffff'),
  flash,
  zoomPunch,
  whip,
  slide,
  shake,
  glitch,
}
