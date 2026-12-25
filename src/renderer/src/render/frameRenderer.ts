import type { Project } from '@shared/schema'
import { drawFrame, frameRequests, type FrameSource } from '../compositor'

/**
 * Draws export frames with the SAME drawFrame() the preview uses, and reads them back as RGBA.
 * Before each frame it awaits `frames.prepare(frameRequests(project, time))`, as the compositor asks, so every
 * video on screen (both sides of a transition included) has seeked to its exact frame.
 * The canvas is the project's own size; main scales to the export preset in ffmpeg.
 */
export function createFrameRenderer(opts: {
  project: Project
  canvas: HTMLCanvasElement | OffscreenCanvas
  frames: FrameSource
}): { render(time: number): Promise<Uint8Array> } {
  const { project, canvas, frames } = opts
  const { width, height } = project.settings
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', {
    willReadFrequently: true,
    alpha: false,
  }) as CanvasRenderingContext2D | null
  if (!ctx) throw new Error('No 2D canvas context in the render window')
  return {
    async render(time) {
      await frames.prepare(frameRequests(project, time))
      ctx.save()
      ctx.clearRect(0, 0, width, height)
      drawFrame({ ctx, width, height, project, time, frames })
      ctx.restore()
      const data = ctx.getImageData(0, 0, width, height).data
      return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    },
  }
}
