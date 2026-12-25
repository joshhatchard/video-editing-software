import type { MediaAsset } from '@shared/schema'

export interface Size {
  width: number
  height: number
}

/** Natural pixel size of anything drawable: <video>, <img>, ImageBitmap, VideoFrame, canvas. */
export function sourceSize(src: CanvasImageSource, asset?: MediaAsset): Size | null {
  const s = src as unknown as Record<string, unknown>
  const pick = (w: string, h: string): Size | null => {
    const width = s[w]
    const height = s[h]
    return typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0
      ? { width, height }
      : null
  }
  return (
    pick('videoWidth', 'videoHeight') ??
    pick('displayWidth', 'displayHeight') ??
    pick('naturalWidth', 'naturalHeight') ??
    pick('width', 'height') ??
    (asset?.width && asset.height ? { width: asset.width, height: asset.height } : null)
  )
}

/**
 * Size of a source scaled to a frame. `cover` fills the frame (cropping the overflow), `contain` fits inside it
 * (letterboxing). The result is centred on the layer position by the caller.
 */
export function fitSize(src: Size, frame: Size, mode: 'cover' | 'contain'): Size {
  const sx = frame.width / src.width
  const sy = frame.height / src.height
  const k = mode === 'cover' ? Math.max(sx, sy) : Math.min(sx, sy)
  return { width: src.width * k, height: src.height * k }
}
