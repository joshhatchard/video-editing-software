import type { DrawContext } from './types'

/**
 * Draw the whole project at `dc.time` onto the canvas. The ONE function used by both preview and export.
 * WS3 owns this folder: tracks bottom-to-top, media clips (cover/contain + transform), effects, transitions,
 * text clips with animations, then captions on top.
 */
export function drawFrame(dc: DrawContext): void {
  const { ctx, width, height, project } = dc
  ctx.save()
  ctx.fillStyle = project.settings.background
  ctx.fillRect(0, 0, width, height)
  ctx.restore()
  // TODO(WS3): paint layers.
}
