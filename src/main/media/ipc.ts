import { handle } from '../ipc'
import { mediaUrl } from '../protocol'
import { notImplemented } from '../notImplemented'

/**
 * WS4 media pipeline.
 * TODO: probe with ffprobe (probe.ts), thumbnails + waveform peaks with ffmpeg into cacheDir('media', id).
 */
export function registerMediaIpc(): void {
  handle('media', {
    import: async () => notImplemented('Importing media', 'WS4'),
    url: async (path) => mediaUrl(path),
    waveform: async () => notImplemented('Waveforms', 'WS4'),
  })
}
