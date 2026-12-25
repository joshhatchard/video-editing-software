import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** Sample rate used for tempo analysis. Plenty for finding beats, and keeps a minute of audio small. */
export const ANALYSIS_RATE = 11025
const HOP = 256 // ~23 ms per onset frame at 11025 Hz
const MIN_BPM = 60
const MAX_BPM = 200

export interface AudioFeatures {
  /** Beats per minute, or null when there is no clear beat (speech, ambience, silence). */
  bpm: number | null
  /** Overall loudness in dBFS (RMS). */
  rmsDb: number
}

/**
 * Onset strength per frame: how much louder each ~23 ms frame is than the one before (log energy, positive part).
 * Beats show up as regular spikes.
 */
export function onsetEnvelope(samples: Float32Array, hop = HOP): Float32Array {
  const frames = Math.floor(samples.length / hop)
  const env = new Float32Array(Math.max(0, frames))
  let prev = 0
  for (let f = 0; f < frames; f++) {
    let e = 0
    for (let i = f * hop; i < (f + 1) * hop; i++) e += samples[i]! * samples[i]!
    const log = Math.log1p(1000 * (e / hop))
    env[f] = Math.max(0, log - prev)
    prev = log
  }
  return env
}

/**
 * Tempo from the onset envelope's autocorrelation. Lags between 60 and 200 BPM are scored, with a gentle
 * preference for 90–150 BPM (where most music sits) so a song isn't read at half or double speed.
 * Returns null when no lag stands out from the average (no steady beat).
 */
export function estimateBpm(samples: Float32Array, sampleRate = ANALYSIS_RATE): number | null {
  const env = onsetEnvelope(samples)
  const fps = sampleRate / HOP
  if (env.length < fps * 4) return null // need a few seconds
  // Blur onsets over a few frames so beats that fall between frames still line up at the right lag.
  const smooth = blur(blur(env))
  const mean = smooth.reduce((a, b) => a + b, 0) / smooth.length
  const x = smooth.map((v) => v - mean)
  const minLag = Math.floor((60 * fps) / MAX_BPM)
  const maxLag = Math.ceil((60 * fps) / MIN_BPM)
  const scores: { lag: number; raw: number; score: number }[] = []
  let zero = 0
  for (let i = 0; i < x.length; i++) zero += x[i]! * x[i]!
  if (zero <= 1e-9) return null
  for (let lag = minLag; lag <= maxLag && lag < x.length; lag++) {
    let s = 0
    for (let i = 0; i + lag < x.length; i++) s += x[i]! * x[i + lag]!
    const raw = s / zero
    const bpm = (60 * fps) / lag
    // Log-normal weight centred on 120 BPM.
    const w = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2)
    scores.push({ lag, raw, score: raw * w })
  }
  if (!scores.length) return null
  const best = scores.reduce((a, b) => (b.score > a.score ? b : a))
  const avgRaw = scores.reduce((a, b) => a + Math.max(0, b.raw), 0) / scores.length
  if (best.raw < 0.1 || best.raw < avgRaw * 2) return null
  // Refine the lag with a parabola through its neighbours for sub-frame accuracy.
  const i = scores.indexOf(best)
  const l = scores[i - 1]?.raw ?? best.raw
  const r = scores[i + 1]?.raw ?? best.raw
  const denom = l - 2 * best.raw + r
  const shift = denom !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / denom)) : 0
  return Math.round((60 * fps) / (best.lag + shift))
}

function blur(v: Float32Array): Float32Array {
  const out = new Float32Array(v.length)
  for (let i = 0; i < v.length; i++)
    out[i] = 0.25 * (v[i - 1] ?? v[i]!) + 0.5 * v[i]! + 0.25 * (v[i + 1] ?? v[i]!)
  return out
}

export function rmsDb(samples: Float32Array): number {
  if (!samples.length) return -Infinity
  let s = 0
  for (let i = 0; i < samples.length; i++) s += samples[i]! * samples[i]!
  return 10 * Math.log10(s / samples.length || 1e-12)
}

/** Tags the music library adds by itself. Users add the mood ones (chill, hype, sad) themselves. */
export function featureTags(f: AudioFeatures): string[] {
  const tags: string[] = []
  if (f.bpm) {
    tags.push(`${f.bpm} bpm`)
    tags.push(f.bpm < 90 ? 'slow' : f.bpm < 115 ? 'mid tempo' : f.bpm < 140 ? 'upbeat' : 'fast')
  }
  if (Number.isFinite(f.rmsDb)) {
    if (f.rmsDb > -16) tags.push('energetic')
    else if (f.rmsDb < -26) tags.push('calm')
  }
  return tags
}

/** The BPM tag on an item, if it has one ("120 bpm" -> 120). */
export function bpmFromTags(tags: readonly string[]): number | null {
  for (const t of tags) {
    const m = /^(\d{2,3}) bpm$/.exec(t)
    if (m) return Number(m[1])
  }
  return null
}

/** Decodes up to `seconds` of audio (skipping a short intro) to mono floats with ffmpeg, then measures it. */
export function makeAudioAnalyzer(ffmpeg: string, seconds = 60) {
  return async (path: string): Promise<AudioFeatures> => {
    const { stdout } = await run(
      ffmpeg,
      [
        '-v',
        'error',
        '-ss',
        '5',
        '-t',
        String(seconds),
        '-i',
        path,
        '-vn',
        '-ac',
        '1',
        '-ar',
        String(ANALYSIS_RATE),
        '-f',
        'f32le',
        '-',
      ],
      { encoding: 'buffer', maxBuffer: ANALYSIS_RATE * 4 * (seconds + 5) },
    )
    let buf = stdout as Buffer
    if (buf.length < ANALYSIS_RATE * 4 * 4) {
      // Short file: the 5 s skip ate most of it, so read from the start.
      buf = (
        await run(
          ffmpeg,
          [
            '-v',
            'error',
            '-t',
            String(seconds),
            '-i',
            path,
            '-vn',
            '-ac',
            '1',
            '-ar',
            String(ANALYSIS_RATE),
            '-f',
            'f32le',
            '-',
          ],
          {
            encoding: 'buffer',
            maxBuffer: ANALYSIS_RATE * 4 * (seconds + 5),
          },
        )
      ).stdout as Buffer
    }
    const samples = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.length / 4))
    return { bpm: estimateBpm(samples), rmsDb: rmsDb(samples) }
  }
}
