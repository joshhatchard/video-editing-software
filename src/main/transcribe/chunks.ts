/** Whisper reads 30 s windows. We cut long audio ourselves, at the quietest moment, so no word is split in two. */
export const MAX_CHUNK_SECONDS = 28
const MIN_CHUNK_SECONDS = 15
const WINDOW_SECONDS = 0.1

export interface AudioChunk {
  start: number // sample index
  end: number // exclusive
}

/** Root-mean-square level of samples[start, end). */
export function rms(samples: Float32Array, start = 0, end = samples.length): number {
  let sum = 0
  const n = Math.max(0, end - start)
  for (let i = start; i < end; i++) sum += samples[i]! * samples[i]!
  return n ? Math.sqrt(sum / n) : 0
}

/**
 * Split audio into chunks no longer than MAX_CHUNK_SECONDS. Each cut lands on the quietest 100 ms window between
 * 15 s and 28 s into the chunk (pauses between sentences), so words aren't cut in half.
 */
export function planChunks(
  samples: Float32Array,
  sampleRate: number,
  maxSeconds = MAX_CHUNK_SECONDS,
): AudioChunk[] {
  const max = Math.floor(maxSeconds * sampleRate)
  const min = Math.floor(Math.min(MIN_CHUNK_SECONDS, maxSeconds / 2) * sampleRate)
  const win = Math.max(1, Math.floor(WINDOW_SECONDS * sampleRate))
  const chunks: AudioChunk[] = []
  let start = 0
  while (samples.length - start > max) {
    let bestAt = start + max
    let best = Infinity
    for (let w = start + min; w + win <= start + max; w += win) {
      const level = rms(samples, w, w + win)
      if (level < best) {
        best = level
        bestAt = w + Math.floor(win / 2)
      }
    }
    chunks.push({ start, end: bestAt })
    start = bestAt
  }
  if (samples.length > start) chunks.push({ start, end: samples.length })
  return chunks
}

/** Below this RMS a chunk is silence. Whisper tends to invent text ("Thank you.") for silence, so we skip it. */
export const SILENCE_RMS = 0.003

export const isSilent = (samples: Float32Array, c: AudioChunk): boolean =>
  rms(samples, c.start, c.end) < SILENCE_RMS
