import { handle } from '../ipc'
import { ffmpegPath } from '../paths'
import { runAnalysis } from './run'

/** WS5 analysis: ffmpeg silencedetect → silences, then the pure detectors in src/shared/analysis. */
export function registerAnalysisIpc(): void {
  handle('analysis', {
    run: (asset, transcript, settings) =>
      runAnalysis({ ffmpegPath: ffmpegPath(), log: (m) => console.warn(m) }, asset, transcript, settings),
  })
}
