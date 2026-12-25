import type { MediaAsset, MediaClip } from '@shared/schema'
import type { DrawContext, LayerPainter } from './types'
import { assetMap, resolveLayers } from './scene'
import { mediaPainter } from './media'
import { withEffects } from './effects'
import { TRANSITIONS } from './transitions'
import { renderText } from './text'
import { drawCaptions } from './captions'
import './fonts'

/**
 * Draw the whole project at `dc.time` onto the canvas. The ONE function used by both preview and export.
 * Order: background, then visual tracks bottom-to-top (media clips with their effects, transitions between
 * adjacent clips, text clips incl. the headline), then caption tracks on top.
 *
 * Deterministic: the same project, time and frames always produce the same draw calls. Jitter (shake, glitch)
 * is seeded by effect id and frame number, never by wall-clock time or Math.random.
 *
 * Export: before each frame, `await frames.prepare(frameRequests(project, time))` (see ./scene).
 */
export function drawFrame(dc: DrawContext): void {
  const { ctx, width, height, project, time } = dc
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  ctx.filter = 'none'
  ctx.fillStyle = project.settings.background
  ctx.fillRect(0, 0, width, height)

  const assets = assetMap(project)
  const painter = (clip: MediaClip): LayerPainter =>
    withEffects(mediaPainter(clip, assets.get(clip.mediaId) as MediaAsset | undefined), clip, time)

  for (const layer of resolveLayers(project, time)) {
    switch (layer.kind) {
      case 'media':
        painter(layer.clip)(dc)
        break
      case 'transition':
        TRANSITIONS[layer.transition.type](
          dc,
          painter(layer.from),
          painter(layer.to),
          layer.progress,
          layer.transition,
        )
        break
      case 'text':
        renderText(dc, layer.clip, time - layer.clip.start)
        break
    }
  }

  for (const track of project.captions) drawCaptions(dc, track)
  ctx.restore()
}
