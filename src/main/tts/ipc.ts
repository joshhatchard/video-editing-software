import { handle } from '../ipc'
import { cacheDir, ffmpegPath } from '../paths'
import { createTtsService, type TtsService } from './service'

let service: TtsService | null = null

export function getTtsService(): TtsService {
  service ??= createTtsService({ platform: process.platform, ffmpeg: ffmpegPath(), outDir: cacheDir('tts') })
  return service
}

/** WS4: free built-in voices. macOS `say`, Windows SAPI, espeak-ng on Linux (dev/CI). Output: 48 kHz mono WAV. */
export function registerTtsIpc(): void {
  handle('tts', {
    voices: () => getTtsService().voices(),
    speak: (request) => getTtsService().speak(request),
  })
}
