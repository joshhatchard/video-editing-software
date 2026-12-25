import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { makeMedia, tempDir } from './testMedia'
import { readWavInfo, readWavSamples } from './wav'

const header = (
  fmt: number,
  channels: number,
  rate: number,
  bits: number,
  data: Buffer,
  dataSize = data.length,
) => {
  const b = Buffer.alloc(44)
  b.write('RIFF', 0)
  b.writeUInt32LE(36 + data.length, 4)
  b.write('WAVE', 8)
  b.write('fmt ', 12)
  b.writeUInt32LE(16, 16)
  b.writeUInt16LE(fmt, 20)
  b.writeUInt16LE(channels, 22)
  b.writeUInt32LE(rate, 24)
  b.writeUInt32LE((rate * channels * bits) / 8, 28)
  b.writeUInt16LE((channels * bits) / 8, 32)
  b.writeUInt16LE(bits, 34)
  b.write('data', 36)
  b.writeUInt32LE(dataSize, 40)
  return Buffer.concat([b, data])
}

describe('readWavInfo', () => {
  it('reads format and duration', () => {
    const wav = header(1, 1, 8000, 16, Buffer.alloc(16000))
    expect(readWavInfo(wav)).toMatchObject({
      format: 1,
      channels: 1,
      sampleRate: 8000,
      bitsPerSample: 16,
      duration: 1,
    })
  })
  it('copes with streamed WAVs whose data size is unknown', () => {
    const wav = header(1, 1, 8000, 16, Buffer.alloc(8000), 0xffffffff)
    expect(readWavInfo(wav).duration).toBe(0.5)
  })
  it('rejects non-WAV data', () => {
    expect(() => readWavInfo(Buffer.from('hello world, not a wav'))).toThrow(/Not a WAV/)
  })
  it('reads WAVs written by ffmpeg (with LIST chunks)', () => {
    const f = makeMedia(join(tempDir(), 't.wav'), ['-f', 'lavfi', '-i', 'sine=duration=0.5', '-ar', '16000'])
    const info = readWavInfo(readFileSync(f))
    expect(info.sampleRate).toBe(16000)
    expect(info.duration).toBeCloseTo(0.5, 2)
  })
})

describe('readWavSamples', () => {
  it('converts 16-bit stereo to mono floats', () => {
    const d = Buffer.alloc(8)
    d.writeInt16LE(16384, 0)
    d.writeInt16LE(-16384, 2) // frame 0 averages to 0
    d.writeInt16LE(32767, 4)
    d.writeInt16LE(32767, 6)
    const { samples, sampleRate } = readWavSamples(header(1, 2, 16000, 16, d))
    expect(sampleRate).toBe(16000)
    expect(samples[0]).toBeCloseTo(0)
    expect(samples[1]).toBeCloseTo(1, 3)
  })
  it('reads 32-bit float', () => {
    const d = Buffer.alloc(8)
    d.writeFloatLE(0.25, 0)
    d.writeFloatLE(-0.5, 4)
    expect(Array.from(readWavSamples(header(3, 1, 16000, 32, d)).samples)).toEqual([0.25, -0.5])
  })
  it('refuses formats it cannot read', () => {
    expect(() => readWavSamples(header(1, 1, 8000, 8, Buffer.alloc(4)))).toThrow(/Unsupported/)
  })
})
