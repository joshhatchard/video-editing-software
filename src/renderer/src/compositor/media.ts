import type { MediaAsset, MediaClip } from '@shared/schema'
import type { DrawContext, LayerPainter } from './types'
import { fitSize, sourceSize } from './layout'
import { mediaSourceTime } from './scene'
import { fadeGain } from './math'

/**
 * Paints one media clip at `dc.time`: fetch the frame, fit it (cover/contain), then place it by the clip's
 * transform (centre x/y in frame fractions, scale, rotation in degrees, opacity). `fadeIn`/`fadeOut` fade the
 * picture as well as the sound (to the layer below, or the background on the main track). Draws nothing when the
 * frame isn't ready yet; the background (or the layer below) shows through.
 */
export function paintMedia(dc: DrawContext, clip: MediaClip, asset: MediaAsset | undefined): void {
  if (!asset || asset.kind === 'audio') return
  const fade = fadeGain(dc.time - clip.start, clip.duration, clip.fadeIn, clip.fadeOut)
  if (fade <= 0) return
  const img = dc.frames.frame(clip.mediaId, mediaSourceTime(clip, dc.time, asset))
  if (!img) return
  const natural = sourceSize(img, asset)
  if (!natural) return
  const { ctx, width, height } = dc
  const fitted = fitSize(natural, { width, height }, clip.fit)
  const tf = clip.transform
  ctx.save()
  ctx.globalAlpha *= tf.opacity * fade
  ctx.translate(tf.x * width, tf.y * height)
  if (tf.rotation) ctx.rotate((tf.rotation * Math.PI) / 180)
  if (tf.scale !== 1) ctx.scale(tf.scale, tf.scale)
  ctx.drawImage(img, -fitted.width / 2, -fitted.height / 2, fitted.width, fitted.height)
  ctx.restore()
}

/** A LayerPainter for the clip, ready to be wrapped by effects or handed to a transition. */
export const mediaPainter =
  (clip: MediaClip, asset: MediaAsset | undefined): LayerPainter =>
  (dc) =>
    paintMedia(dc, clip, asset)

/** Run `fn` with the context scaled/rotated about frame point (cx, cy). Effects use this for camera moves. */
export function aroundPoint(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  op: { scale?: number; rotate?: number; dx?: number; dy?: number },
  fn: () => void,
): void {
  ctx.save()
  ctx.translate(cx + (op.dx ?? 0), cy + (op.dy ?? 0))
  if (op.rotate) ctx.rotate(op.rotate)
  if (op.scale !== undefined && op.scale !== 1) ctx.scale(op.scale, op.scale)
  ctx.translate(-cx, -cy)
  fn()
  ctx.restore()
}
