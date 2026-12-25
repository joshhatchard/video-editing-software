import { handle } from '../ipc'
import { cacheDir, ffmpegPath, ffprobePath } from '../paths'
import { mediaUrl } from '../protocol'
import { createMediaImporter, type MediaImporter } from './importer'

let importer: MediaImporter | null = null

/** One importer per app run: it dedupes work on the same file and limits simultaneous encodes. */
export function getMediaImporter(): MediaImporter {
  importer ??= createMediaImporter({
    ffmpeg: ffmpegPath(),
    ffprobe: ffprobePath(),
    cacheRoot: cacheDir('media'),
  })
  return importer
}

/** WS4 media pipeline: probe, 720p proxy when needed, thumbnail, waveform peaks, all cached per file version. */
export function registerMediaIpc(): void {
  handle('media', {
    import: (paths, role) => getMediaImporter().importFiles(paths, role),
    url: async (path) => mediaUrl(path),
    waveform: (asset) => getMediaImporter().waveform(asset),
  })
}
