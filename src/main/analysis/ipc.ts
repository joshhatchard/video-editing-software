import { handle } from '../ipc'
import { notImplemented } from '../notImplemented'

/** WS5 analysis: ffmpeg silencedetect → silences, then the pure detectors in src/shared/analysis. */
export function registerAnalysisIpc(): void {
  handle('analysis', {
    run: async () => notImplemented('Footage analysis', 'WS5'),
  })
}
