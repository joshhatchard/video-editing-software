import type { Project } from '@shared/schema'
import { loadFonts } from '../compositor'
import { createDomMediaLoader, type RenderMedia } from './domMediaLoader'
import { createFrameRenderer } from './frameRenderer'
import { SeekingFrameSource } from './seekingFrameSource'

/**
 * Entry of the hidden export window (render.html). Main drives it with executeJavaScript:
 *   await cutroomRender.load({ project, media })
 *   const rgba = await cutroomRender.frame(time)   // Uint8Array, width × height × 4
 * The window has no preload and no Node; it only draws.
 */
export interface RenderLoadPayload {
  project: Project
  media: Record<string, RenderMedia>
}

export interface CutroomRender {
  load(payload: RenderLoadPayload): Promise<{ width: number; height: number }>
  frame(time: number): Promise<Uint8Array>
  dispose(): void
}

let source: SeekingFrameSource | null = null
let renderer: ReturnType<typeof createFrameRenderer> | null = null

const api: CutroomRender = {
  async load({ project, media }) {
    api.dispose()
    // Bundled fonts must be ready before the first frame, or early frames draw text in a fallback font.
    await loadFonts()
    document.documentElement.dataset.fontsReady = 'true'
    source = new SeekingFrameSource(createDomMediaLoader(media))
    const canvas = document.getElementById('frame') as HTMLCanvasElement
    renderer = createFrameRenderer({ project, canvas, frames: source })
    return { width: project.settings.width, height: project.settings.height }
  },
  async frame(time) {
    if (!renderer) throw new Error('Render window has no project loaded')
    return renderer.render(time)
  },
  dispose() {
    source?.dispose()
    source = null
    renderer = null
  },
}

;(window as unknown as { cutroomRender: CutroomRender }).cutroomRender = api
document.documentElement.dataset.ready = 'true'
