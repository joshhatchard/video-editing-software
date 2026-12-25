import { describe, expect, it } from 'vitest'
import { levelsFromPcm, pickThreshold, WindowMeter, type AudioLevels } from './levels'

const RATE = 16000
/** `seconds` of a 440 Hz tone at `db` dBFS RMS, or silence-ish noise when tone is false. */
function signal(parts: { seconds: number; db: number; tone: boolean }[]): Int16Array {
  const out: number[] = []
  let seed = 1
  const rand = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  for (const p of parts) {
    const amp = Math.pow(10, p.db / 20) * 32767
    for (let i = 0; i < p.seconds * RATE; i++) {
      out.push(
        p.tone ? amp * Math.SQRT2 * Math.sin((2 * Math.PI * 440 * i) / RATE) : amp * Math.sqrt(3) * rand(),
      )
    }
  }
  return Int16Array.from(out, (v) => Math.round(v))
}

const lv = (over: Partial<AudioLevels>): AudioLevels => ({
  noiseFloorDb: -70,
  medianDb: -25,
  speechDb: -18,
  windows: 500,
  envelope: { step: 0.01, db: [] },
  ...over,
})

describe('levelsFromPcm', () => {
  it('measures the noise floor, median and loud end', () => {
    const pcm = signal([
      { seconds: 1, db: -50, tone: false },
      { seconds: 3, db: -20, tone: true },
      { seconds: 1, db: -50, tone: false },
    ])
    const l = levelsFromPcm(pcm)
    expect(l.windows).toBe(100)
    expect(l.noiseFloorDb).toBeCloseTo(-50, 0)
    expect(l.speechDb).toBeCloseTo(-20, 0)
    expect(l.envelope.step).toBe(0.01)
    expect(l.envelope.db).toHaveLength(500)
    expect(l.envelope.db[0]!).toBeLessThan(-45)
    expect(l.envelope.db[200]!).toBeGreaterThan(-25)
  })

  it('accepts bytes split at odd offsets', () => {
    const pcm = signal([{ seconds: 0.5, db: -20, tone: true }])
    const bytes = Buffer.from(pcm.buffer)
    const m = new WindowMeter()
    m.pushBytes(bytes.subarray(0, 1001))
    m.pushBytes(bytes.subarray(1001))
    expect(m.levels()).toEqual(levelsFromPcm(pcm))
  })
})

describe('pickThreshold', () => {
  it('keeps the setting in a quiet room', () => {
    expect(pickThreshold(-38, lv({ noiseFloorDb: -65 }))).toBe(-38)
  })

  it('rises just above the noise floor in a noisy room', () => {
    expect(pickThreshold(-38, lv({ noiseFloorDb: -40, speechDb: -18 }))).toBe(-33.4)
    expect(pickThreshold(-38, lv({ noiseFloorDb: -34, speechDb: -16 }))).toBe(-28)
  })

  it('never comes within 10 dB of the loud end of the speech', () => {
    expect(pickThreshold(-38, lv({ noiseFloorDb: -36, speechDb: -24 }))).toBe(-34)
  })

  it('leaves the setting alone when speech and room tone can’t be told apart, or the clip is tiny', () => {
    expect(pickThreshold(-38, lv({ noiseFloorDb: -30, speechDb: -24 }))).toBe(-38)
    expect(pickThreshold(-38, lv({ noiseFloorDb: -30, windows: 5 }))).toBe(-38)
  })
})
