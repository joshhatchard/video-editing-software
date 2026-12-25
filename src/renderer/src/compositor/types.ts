import type {
  Effect,
  MediaClip,
  Project,
  TextClip,
  Transition,
  TransitionType,
  EffectType,
} from '@shared/schema'

/**
 * Provides decoded frames for media clips. Preview uses <video> elements; export (WS7) may use
 * WebCodecs for frame-accurate decoding. Both must return a frame for SOURCE time `sourceTime`.
 */
export interface FrameSource {
  /** Returns something drawable, or null if not ready (draw black / last frame). */
  frame(mediaId: string, sourceTime: number): CanvasImageSource | null
  /** Called once per frame before drawing so sources can seek/prefetch. Export awaits it. */
  prepare(requests: { mediaId: string; sourceTime: number }[]): Promise<void>
}

export interface DrawContext {
  ctx: CanvasRenderingContext2D
  width: number
  height: number
  project: Project
  time: number
  frames: FrameSource
}

/** Draws one layer (clip) with its transform. Effects wrap this. */
export type LayerPainter = (dc: DrawContext) => void

/** progress 0..1 across the window; intensity 0..1. Must be pure (same input → same pixels) so preview == export. */
export type EffectRenderer = (
  dc: DrawContext,
  paint: LayerPainter,
  effect: Effect,
  progress: number,
  clip: MediaClip,
) => void

/** Draws the overlap of two clips. `progress` runs 0..1 across the transition window. */
export type TransitionRenderer = (
  dc: DrawContext,
  paintFrom: LayerPainter,
  paintTo: LayerPainter,
  progress: number,
  transition: Transition,
) => void

export type TextRenderer = (dc: DrawContext, clip: TextClip, localTime: number) => void

export type EffectRegistry = Record<EffectType, EffectRenderer>
export type TransitionRegistry = Record<TransitionType, TransitionRenderer>
