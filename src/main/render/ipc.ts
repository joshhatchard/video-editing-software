import { handle } from '../ipc'
import { notImplemented } from '../notImplemented'

/**
 * WS7 export. Plan: a hidden BrowserWindow loads the renderer's compositor in "render mode", draws each
 * frame with the SAME drawFrame() used for preview, sends RGBA frames to main, which pipes them to ffmpeg
 * (libx264, yuv420p) while ffmpeg mixes the audio (clip volumes, fades, music ducking). Emits 'renderProgress'.
 */
export function registerRenderIpc(): void {
  handle('render', {
    start: async () => notImplemented('Export', 'WS7'),
    cancel: async () => undefined,
  })
}
