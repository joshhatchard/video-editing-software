import { describe, expect, it } from 'vitest'
import { isSilent, MAX_CHUNK_SECONDS, planChunks, rms } from './chunks'

const SR = 1000 // small rate keeps tests fast; the planner only cares about seconds
const tone = (seconds: number, quietAt: number[] = []): Float32Array => {
  const s = new Float32Array(Math.round(seconds * SR))
  for (let i = 0; i < s.length; i++) s[i] = 0.5 * Math.sin(i / 3)
  for (const q of quietAt) s.fill(0, Math.round(q * SR), Math.round((q + 0.3) * SR))
  return s
}

describe('rms', () => {
  it('measures level', () => {
    expect(rms(new Float32Array([1, -1, 1, -1]))).toBe(1)
    expect(rms(new Float32Array(0))).toBe(0)
  })
})

describe('planChunks', () => {
  it('keeps short audio in one chunk', () => {
    expect(planChunks(tone(10), SR)).toEqual([{ start: 0, end: 10 * SR }])
  })
  it('cuts long audio at the quiet moment', () => {
    const chunks = planChunks(tone(45, [20]), SR)
    expect(chunks).toHaveLength(2)
    const cutAt = chunks[0]!.end / SR
    expect(cutAt).toBeGreaterThanOrEqual(20)
    expect(cutAt).toBeLessThanOrEqual(20.3)
  })
  it('covers the whole file with contiguous chunks no longer than the max', () => {
    const s = tone(200, [22, 50, 75, 120])
    const chunks = planChunks(s, SR)
    expect(chunks[0]!.start).toBe(0)
    expect(chunks.at(-1)!.end).toBe(s.length)
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i]!
      expect((c.end - c.start) / SR).toBeLessThanOrEqual(MAX_CHUNK_SECONDS)
      if (i > 0) expect(c.start).toBe(chunks[i - 1]!.end)
    }
  })
  it('flags silent chunks', () => {
    const s = new Float32Array(SR * 2)
    expect(isSilent(s, { start: 0, end: s.length })).toBe(true)
    expect(isSilent(tone(2), { start: 0, end: 2 * SR })).toBe(false)
  })
})
