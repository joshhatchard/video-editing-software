import { emit, handle } from '../ipc'
import { cacheDir, dataDir, ffmpegPath } from '../paths'
import { MockTranscriber } from './mock'
import { createTranscribeService, type TranscribeService } from './service'
import type { Transcriber } from './types'
import { WhisperTranscriber } from './whisper'

let service: TranscribeService | null = null

/** CUTROOM_TRANSCRIBER=mock gives a fake transcript offline (e2e, UI work). Default: local Whisper. */
export function pickTranscriber(env: NodeJS.ProcessEnv = process.env): Transcriber {
  if (env.CUTROOM_TRANSCRIBER === 'mock') return new MockTranscriber()
  return new WhisperTranscriber({
    cacheDir: dataDir('models'),
    model: env.CUTROOM_WHISPER_MODEL || undefined,
  })
}

export function getTranscribeService(): TranscribeService {
  service ??= createTranscribeService({
    ffmpeg: ffmpegPath(),
    transcriber: pickTranscriber(),
    cacheDir: cacheDir('transcripts'),
    emit: (p) => emit('transcribeProgress', p),
  })
  return service
}

/** WS4: extract 16 kHz mono WAV with ffmpeg, run local Whisper with word timings. Emits 'transcribeProgress'. */
export function registerTranscribeIpc(): void {
  handle('transcribe', {
    run: (asset, opts) => getTranscribeService().run(asset, opts),
    cancel: (mediaId) => getTranscribeService().cancel(mediaId),
  })
}
