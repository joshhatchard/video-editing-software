import type { DrawContext, LayerPainter } from './types'
import { withScratch } from './canvas'
import { noise, snoise } from './math'

const CHANNELS = ['#ff0000', '#00ff00', '#0000ff'] as const

/**
 * Paints a layer with a digital glitch: RGB channels pulled apart sideways, then a few horizontal slices
 * jittered. `amount` 0..1 scales both. Offsets come from `seed` and the frame number only, so the same frame
 * always glitches the same way (preview == export).
 */
export function paintGlitched(
  dc: DrawContext,
  paint: LayerPainter,
  amount: number,
  seed: number,
  frame: number,
): void {
  if (amount <= 0.01) {
    paint(dc)
    return
  }
  const { width: W, height: H, ctx } = dc
  withScratch(W, H, (layer) => {
    paint({ ...dc, ctx: layer.ctx })
    withScratch(W, H, (combined) => {
      const shift = amount * 0.03 * W * (0.6 + 0.4 * noise(seed, frame, 1))
      const dir = noise(seed, frame, 2) < 0.5 ? -1 : 1
      const offsets = [-shift * dir, 0, shift * dir]
      combined.ctx.globalCompositeOperation = 'lighter'
      CHANNELS.forEach((color, i) => {
        withScratch(W, H, (ch) => {
          ch.ctx.drawImage(layer.canvas, 0, 0)
          ch.ctx.globalCompositeOperation = 'multiply'
          ch.ctx.fillStyle = color
          ch.ctx.fillRect(0, 0, W, H)
          ch.ctx.globalCompositeOperation = 'destination-in'
          ch.ctx.drawImage(layer.canvas, 0, 0)
          combined.ctx.drawImage(ch.canvas, offsets[i]!, 0)
        })
      })
      combined.ctx.globalCompositeOperation = 'source-over'

      ctx.drawImage(combined.canvas, 0, 0, W, H)
      const slices = 2 + Math.floor(noise(seed, frame, 3) * 5 * amount + amount * 2)
      for (let i = 0; i < slices; i++) {
        const y = Math.floor(noise(seed, frame, 10 + i) * H)
        const h = Math.max(2, Math.floor((0.015 + noise(seed, frame, 30 + i) * 0.07) * H))
        const dx = snoise(seed, frame, 50 + i) * amount * 0.12 * W
        ctx.drawImage(combined.canvas, 0, y, W, h, dx, y, W, h)
      }
    })
  })
}
