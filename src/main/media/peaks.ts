import { runTool } from './ffmpeg'

/** Sample rate we decode to for peaks. Plenty for drawing; keeps an hour of audio around 55 MB streamed, never buffered. */
export const PEAK_SAMPLE_RATE = 8000
/** Peaks per second of audio (one value per 10 ms). The timeline can downsample with `downsamplePeaks`. */
export const PEAKS_PER_SECOND = 100

/**
 * Streams signed 16-bit little-endian mono PCM and keeps the max |amplitude| per window, as 0..1.
 * Values are NOT normalised to the loudest point, so quiet and loud clips compare honestly on the timeline.
 */
export class PeakAccumulator {
  private readonly peaks: number[] = []
  private current = 0
  private count = 0
  private carry: number | null = null // odd byte left over between chunks

  constructor(private readonly samplesPerPeak: number) {
    if (!Number.isInteger(samplesPerPeak) || samplesPerPeak < 1)
      throw new Error('samplesPerPeak must be >= 1')
  }

  push(chunk: Buffer): void {
    let i = 0
    if (this.carry !== null && chunk.length > 0) {
      this.sample(Buffer.from([this.carry, chunk[0]!]).readInt16LE(0))
      this.carry = null
      i = 1
    }
    for (; i + 1 < chunk.length; i += 2) this.sample(chunk.readInt16LE(i))
    if (i < chunk.length) this.carry = chunk[i]!
  }

  private sample(v: number): void {
    const a = Math.abs(v) / 32768
    if (a > this.current) this.current = a
    if (++this.count === this.samplesPerPeak) this.flush()
  }

  private flush(): void {
    this.peaks.push(Math.round(Math.min(1, this.current) * 1000) / 1000)
    this.current = 0
    this.count = 0
  }

  /** Finish and return the peaks (a trailing partial window counts as one peak). */
  result(): number[] {
    if (this.count > 0) this.flush()
    return this.peaks
  }
}

/** Reduce peaks to `target` values by taking the max of each group (for zoomed-out timelines). */
export function downsamplePeaks(peaks: number[], target: number): number[] {
  if (target <= 0) return []
  if (peaks.length <= target) return peaks.slice()
  const out: number[] = []
  const step = peaks.length / target
  for (let i = 0; i < target; i++) {
    let m = 0
    const end = Math.min(peaks.length, Math.round((i + 1) * step))
    for (let j = Math.round(i * step); j < end; j++) m = Math.max(m, peaks[j]!)
    out.push(m)
  }
  return out
}

/** Decode a file's audio with ffmpeg and return PEAKS_PER_SECOND peaks per second (empty when it has no audio). */
export async function extractPeaks(
  ffmpeg: string,
  filePath: string,
  signal?: AbortSignal,
): Promise<number[]> {
  const acc = new PeakAccumulator(PEAK_SAMPLE_RATE / PEAKS_PER_SECOND)
  await runTool(
    ffmpeg,
    ['-v', 'error', '-i', filePath, '-vn', '-ac', '1', '-ar', String(PEAK_SAMPLE_RATE), '-f', 's16le', '-'],
    { signal, onStdout: (c) => acc.push(c) },
  )
  return acc.result()
}
