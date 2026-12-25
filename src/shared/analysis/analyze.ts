import {
  AnalysisSettings,
  type AnalysisResult,
  type CutReason,
  type CutSuggestion,
  type EditOp,
  type TimeRange,
  type Transcript,
} from '../schema'
import {
  deadAirCuts,
  findFillers,
  findRetakeSpans,
  findStutters,
  findVoicedGaps,
  mergeSuggestions,
  retakeGroupsFromSpans,
  retakesToCuts,
  silencesToCuts,
  wordGapSilences,
} from './detect'
import { snapCutsToQuiet, type Envelope } from './energy'
import { fitWordsToAudio } from './fit'
import { round, unionRanges } from './ranges'

export type AnalyzeInput = {
  mediaId: string
  /** Media duration in seconds; lets silence at the very end be cut as dead air. */
  duration?: number
  transcript: Transcript | null
  /**
   * Silent ranges from ffmpeg `silencedetect` (source time). `null` when the audio wasn't measured
   * (no audio track, or ffmpeg unavailable): pauses between words stand in for it.
   */
  silences: TimeRange[] | null
  settings?: Partial<AnalysisSettings>
  /** Loudness every few ms; when given, transcript-based cut edges move into the quietest spot nearby. */
  energy?: Envelope
  /** Inject for deterministic tests. */
  now?: () => string
  makeId?: () => string
}

/** Fill in defaults for any settings the caller left out. */
export function resolveSettings(partial?: Partial<AnalysisSettings>): AnalysisSettings {
  return AnalysisSettings.parse(partial ?? {})
}

/**
 * Run every detector on one media file and return a merged, non-overlapping cut list. Pure: the main
 * process measures silences with ffmpeg and passes them in.
 */
export function analyze(input: AnalyzeInput): AnalysisResult {
  const s = resolveSettings(input.settings)
  const { mediaId, duration, transcript } = input
  const ctx = { mediaId, makeId: input.makeId }
  const measured = input.silences ? unionRanges(input.silences) : null
  // Word timings from the transcriber can run through pauses; line them up with the measured audio.
  const t =
    transcript && transcript.words.length
      ? {
          ...transcript,
          mediaId,
          words: measured ? fitWordsToAudio(transcript.words, measured) : transcript.words,
        }
      : null
  const words = t?.words ?? []
  const silences = measured ?? (t ? wordGapSilences(t, Math.min(0.2, s.minSilence), duration) : [])

  const all: CutSuggestion[] = []
  // Pauses measured from word timings alone may hide a dropped "um", so trust them a little less.
  all.push(
    ...silencesToCuts(mediaId, silences, s, {
      duration,
      words,
      confidence: measured ? undefined : 0.7,
      makeId: input.makeId,
    }),
  )

  let retakes: AnalysisResult['retakes'] = []
  if (t) {
    all.push(...deadAirCuts(t, s, duration, ctx))
    if (measured) all.push(...findVoicedGaps(t, measured, s, ctx))
    const wordCuts = [...findFillers(t, s, ctx), ...findStutters(t, s, ctx)]
    if (s.detectRetakes) {
      const spans = findRetakeSpans(t, s)
      retakes = retakeGroupsFromSpans(t, spans)
      wordCuts.push(...retakesToCuts(t, spans, s, ctx))
    }
    all.push(
      ...snapCutsToQuiet(wordCuts, input.energy, {
        duration,
        silences: measured ?? [],
        padding: s.padding,
      }),
    )
  }

  const protect = words.map((w) => ({ start: w.start, end: w.end }))
  const suggestions = mergeSuggestions(all, { gap: 0.1, protect }).map((c) =>
    duration === undefined ? c : { ...c, sourceEnd: round(Math.min(c.sourceEnd, duration)) },
  )

  return {
    mediaId,
    silences: silences.map((r) => ({ start: round(r.start), end: round(r.end) })),
    suggestions: suggestions.filter((c) => c.sourceEnd > c.sourceStart),
    retakes,
    createdAt: input.now ? input.now() : new Date().toISOString(),
  }
}

/**
 * Turn accepted suggestions into `cutSource` edit ops for `applyEditList`. Skip anything below
 * `minConfidence` or whose reason is excluded.
 */
export function suggestionsToEditOps(
  suggestions: readonly CutSuggestion[],
  opts: { minConfidence?: number; reasons?: readonly CutReason[] } = {},
): EditOp[] {
  const min = opts.minConfidence ?? 0
  return suggestions
    .filter((c) => c.confidence >= min && (!opts.reasons || opts.reasons.includes(c.reason)))
    .map((c) => ({
      op: 'cutSource' as const,
      mediaId: c.mediaId,
      sourceStart: c.sourceStart,
      sourceEnd: c.sourceEnd,
      cause: c.reason,
      reason: (c.note ?? c.reason).slice(0, 300),
    }))
}
