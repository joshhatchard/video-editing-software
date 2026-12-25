import type { AnalysisResult, AnalysisSettings, MediaAsset, TimeRange, Transcript } from '@shared/schema'
import { analyze, resolveSettings } from '@shared/analysis'
import { measureLevels, pickThreshold, type AudioLevels } from './levels'
import { detectSilences, type SilenceDetectOptions } from './silencedetect'

export type AnalysisDeps = {
  ffmpegPath: string
  /** Swappable for tests. */
  detect?: (ffmpeg: string, path: string, opts: SilenceDetectOptions) => Promise<TimeRange[]>
  levels?: (ffmpeg: string, path: string, opts: { signal?: AbortSignal }) => Promise<AudioLevels>
  now?: () => string
  log?: (message: string) => void
}

/**
 * Footage analysis for one asset: measure silences with ffmpeg (finer than `minSilence`, so gaps with
 * sound in them can be told apart from quiet ones), then run the pure detectors. If ffmpeg can't read
 * the audio, the analysis still runs on word timings alone.
 */
export async function runAnalysis(
  deps: AnalysisDeps,
  asset: MediaAsset,
  transcript: Transcript | null,
  partial?: Partial<AnalysisSettings>,
  signal?: AbortSignal,
): Promise<AnalysisResult> {
  const settings = resolveSettings(partial)
  const now = deps.now ?? (() => new Date().toISOString())
  if (asset.kind === 'image') {
    return { mediaId: asset.id, silences: [], suggestions: [], retakes: [], createdAt: now() }
  }

  let silences: TimeRange[] | null = null
  let energy: AudioLevels['envelope'] | undefined
  if (asset.hasAudio) {
    const detect = deps.detect ?? detectSilences
    const levels = deps.levels ?? measureLevels
    try {
      // In a noisy room the background can sit above the threshold, so nothing reads as silence:
      // measure the noise floor first and raise the threshold just above it when needed.
      let thresholdDb = settings.silenceThresholdDb
      try {
        const lv = await levels(deps.ffmpegPath, asset.path, { signal })
        thresholdDb = pickThreshold(settings.silenceThresholdDb, lv)
        energy = lv.envelope
        if (thresholdDb !== settings.silenceThresholdDb)
          deps.log?.(
            `analysis: ${asset.name} noise floor ${lv.noiseFloorDb} dB, silence threshold raised to ${thresholdDb} dB`,
          )
      } catch (err) {
        if (signal?.aborted) throw err
      }
      silences = await detect(deps.ffmpegPath, asset.path, {
        thresholdDb,
        minDuration: Math.min(0.15, settings.minSilence),
        duration: asset.duration || undefined,
        signal,
      })
    } catch (err) {
      if (signal?.aborted) throw err
      deps.log?.(`analysis: silence detection failed for ${asset.name}, using word timings: ${String(err)}`)
    }
  }

  const usable = transcript && transcript.mediaId === asset.id ? transcript : null
  if (transcript && !usable)
    deps.log?.(`analysis: transcript is for ${transcript.mediaId}, not ${asset.id}; ignored`)

  return analyze({
    mediaId: asset.id,
    duration: asset.duration || undefined,
    transcript: usable,
    silences,
    settings,
    energy,
    now,
  })
}
