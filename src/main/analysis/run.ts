import type { AnalysisResult, AnalysisSettings, MediaAsset, TimeRange, Transcript } from '@shared/schema'
import { analyze, resolveSettings } from '@shared/analysis'
import { detectSilences, type SilenceDetectOptions } from './silencedetect'

export type AnalysisDeps = {
  ffmpegPath: string
  /** Swappable for tests. */
  detect?: (ffmpeg: string, path: string, opts: SilenceDetectOptions) => Promise<TimeRange[]>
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
  if (asset.hasAudio) {
    const detect = deps.detect ?? detectSilences
    try {
      silences = await detect(deps.ffmpegPath, asset.path, {
        thresholdDb: settings.silenceThresholdDb,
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
    now,
  })
}
