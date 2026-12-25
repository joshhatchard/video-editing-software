import { handle } from '../ipc'
import { notImplemented } from '../notImplemented'

/** WS4 media pipeline. Pick the engine by process.platform. */
export function registerTtsIpc(): void {
  handle('tts', {
    voices: async () => [],
    speak: async () => notImplemented('Voiceover', 'WS4'),
  })
}
