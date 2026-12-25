import { describe, expect, it } from 'vitest'
import { downsamplePeaks, PeakAccumulator } from './peaks'

const pcm = (samples: number[]): Buffer => {
  const b = Buffer.alloc(samples.length * 2)
  samples.forEach((s, i) => b.writeInt16LE(s, i * 2))
  return b
}

describe('PeakAccumulator', () => {
  it('keeps the max absolute amplitude per window as 0..1', () => {
    const acc = new PeakAccumulator(2)
    acc.push(pcm([0, 16384, -32768, 100, 3277]))
    expect(acc.result()).toEqual([0.5, 1, 0.1])
  })
  it('handles samples split across chunks, even mid-byte', () => {
    const data = pcm([1000, -2000, 3000, -4000, 5000, -6000])
    const whole = new PeakAccumulator(3)
    whole.push(data)
    const split = new PeakAccumulator(3)
    for (let i = 0; i < data.length; i += 3) split.push(data.subarray(i, i + 3))
    expect(split.result()).toEqual(whole.result())
  })
  it('returns no peaks for silence-free empty input', () => {
    expect(new PeakAccumulator(80).result()).toEqual([])
  })
  it('rejects a bad window size', () => {
    expect(() => new PeakAccumulator(0)).toThrow()
  })
})

describe('downsamplePeaks', () => {
  it('takes the max of each group', () => {
    expect(downsamplePeaks([0.1, 0.9, 0.2, 0.3, 0.5, 0.4], 3)).toEqual([0.9, 0.3, 0.5])
  })
  it('returns a copy when already small enough', () => {
    const p = [0.1, 0.2]
    const out = downsamplePeaks(p, 5)
    expect(out).toEqual(p)
    expect(out).not.toBe(p)
  })
  it('handles uneven groups', () => {
    expect(downsamplePeaks([1, 0, 0, 0, 0, 0.5, 0], 2)).toEqual([1, 0.5])
    expect(downsamplePeaks([1, 2], 0)).toEqual([])
  })
})
