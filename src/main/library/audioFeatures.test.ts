import { describe, expect, it } from 'vitest'
import { ANALYSIS_RATE, bpmFromTags, estimateBpm, featureTags, rmsDb } from './audioFeatures'

/** A click track: short 1 kHz blips on every beat, optional off-beat hats, with a little noise. */
function clicks(bpm: number, seconds: number, opts: { hats?: boolean; amp?: number } = {}): Float32Array {
  const out = new Float32Array(Math.round(ANALYSIS_RATE * seconds))
  const beat = 60 / bpm
  let seed = 1
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.01
  for (let i = 0; i < out.length; i++) {
    const t = i / ANALYSIS_RATE
    const inBeat = t % beat
    const kick = inBeat < 0.03 ? Math.sin(2 * Math.PI * 1000 * t) * (1 - inBeat / 0.03) : 0
    const off = Math.abs(inBeat - beat / 2)
    const hat = opts.hats && off < 0.01 ? Math.sin(2 * Math.PI * 3000 * t) * 0.3 : 0
    out[i] = (kick + hat) * (opts.amp ?? 0.8) + noise()
  }
  return out
}

describe('estimateBpm', () => {
  it.each([90, 100, 120, 128, 140])('finds %i BPM in a click track', (bpm) => {
    const got = estimateBpm(clicks(bpm, 20))
    expect(got).not.toBeNull()
    expect(Math.abs(got! - bpm)).toBeLessThanOrEqual(2)
  })
  it('is not fooled into double time by off-beat hats', () => {
    const got = estimateBpm(clicks(110, 20, { hats: true }))
    expect(Math.abs(got! - 110)).toBeLessThanOrEqual(2)
  })
  it('returns null for steady noise and silence', () => {
    let seed = 7
    const noise = new Float32Array(ANALYSIS_RATE * 10).map(
      () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.5,
    )
    expect(estimateBpm(noise)).toBeNull()
    expect(estimateBpm(new Float32Array(ANALYSIS_RATE * 10))).toBeNull()
  })
  it('needs a few seconds of audio', () => {
    expect(estimateBpm(clicks(120, 2))).toBeNull()
  })
})

describe('tags', () => {
  it('names tempo and energy', () => {
    expect(featureTags({ bpm: 124, rmsDb: -12 })).toEqual(['124 bpm', 'upbeat', 'energetic'])
    expect(featureTags({ bpm: 80, rmsDb: -30 })).toEqual(['80 bpm', 'slow', 'calm'])
    expect(featureTags({ bpm: 100, rmsDb: -20 })).toEqual(['100 bpm', 'mid tempo'])
    expect(featureTags({ bpm: 160, rmsDb: -Infinity })).toEqual(['160 bpm', 'fast'])
    expect(featureTags({ bpm: null, rmsDb: -20 })).toEqual([])
  })
  it('reads BPM back from tags', () => {
    expect(bpmFromTags(['upbeat', '128 bpm'])).toBe(128)
    expect(bpmFromTags(['upbeat'])).toBeNull()
  })
  it('measures loudness', () => {
    expect(rmsDb(new Float32Array(100).fill(1))).toBeCloseTo(0)
    expect(rmsDb(new Float32Array(100).fill(0.1))).toBeCloseTo(-20)
    expect(rmsDb(new Float32Array(0))).toBe(-Infinity)
  })
})

describe('real ffmpeg on a generated beat', async () => {
  const { existsSync } = await import('node:fs')
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { execFileSync } = await import('node:child_process')
  const ffmpeg = (await import('ffmpeg-static')).default as unknown as string | null
  const { makeAudioAnalyzer } = await import('./audioFeatures')
  const ok = !!ffmpeg && existsSync(ffmpeg)

  it.skipIf(!ok)(
    'decodes a 120 BPM pulse file and finds the tempo',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'cutroom-bpm-'))
      try {
        const file = join(dir, 'beat.wav')
        execFileSync(ffmpeg!, [
          '-v',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          "aevalsrc='if(lt(mod(t,0.5),0.03),0.8*sin(2*PI*1000*t),0)':s=22050:d=20",
          file,
        ])
        const f = await makeAudioAnalyzer(ffmpeg!)(file)
        expect(Math.abs(f.bpm! - 120)).toBeLessThanOrEqual(2)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
    30_000,
  )
})
