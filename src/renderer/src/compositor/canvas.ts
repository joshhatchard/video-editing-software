/**
 * Scratch canvases for effects that need to draw a layer off-screen first (glitch RGB split, slice jitter).
 * Uses OffscreenCanvas when available (preview and the export render window both have it), otherwise a DOM canvas.
 * Tests swap the factory for a fake.
 */
export interface ScratchCanvas {
  canvas: CanvasImageSource & { width: number; height: number }
  ctx: CanvasRenderingContext2D
}

export type CanvasFactory = (width: number, height: number) => ScratchCanvas

const defaultFactory: CanvasFactory = (width, height) => {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height)
    // OffscreenCanvasRenderingContext2D has the drawing API we use; the cast keeps one type through the compositor.
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D
    return { canvas, ctx }
  }
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return { canvas, ctx: canvas.getContext('2d')! }
}

let factory: CanvasFactory = defaultFactory
const pool: ScratchCanvas[] = []

/** For tests: replace how scratch canvases are made. Pass nothing to restore the default. */
export function setCanvasFactory(f?: CanvasFactory): void {
  factory = f ?? defaultFactory
  pool.length = 0
}

/**
 * Borrow a cleared scratch canvas of the given size for the duration of `fn`. Nested calls get different canvases.
 * Canvases are reused across frames so playback doesn't allocate a 1080x1920 surface per frame.
 */
export function withScratch<T>(width: number, height: number, fn: (s: ScratchCanvas) => T): T {
  const i = pool.findIndex((s) => s.canvas.width === width && s.canvas.height === height)
  const s = i >= 0 ? pool.splice(i, 1)[0]! : factory(width, height)
  s.ctx.setTransform(1, 0, 0, 1, 0, 0)
  s.ctx.globalAlpha = 1
  s.ctx.globalCompositeOperation = 'source-over'
  s.ctx.filter = 'none'
  s.ctx.clearRect(0, 0, width, height)
  try {
    return fn(s)
  } finally {
    if (pool.length < 6) pool.push(s)
  }
}
