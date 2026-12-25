import { handle } from '../ipc'
import { notImplemented } from '../notImplemented'

/** WS4 media pipeline: extract 16 kHz mono WAV with ffmpeg, then run a Transcriber. Emits 'transcribeProgress'. */
export function registerTranscribeIpc(): void {
  handle('transcribe', {
    run: async () => notImplemented('Transcription', 'WS4'),
    cancel: async () => undefined,
  })
}
