import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { TranscribeProgress } from '@shared/schema'
import { AbortError } from '../media/ffmpeg'
import { tempDir } from '../media/testMedia'
import { modelFor, WhisperTranscriber, type AsrPipeline } from './whisper'

/** 16-bit mono WAV from float samples. */
function wav(samples: Float32Array, rate = 16000): string {
  const data = Buffer.alloc(samples.length * 2)
  samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2))
  const h = Buffer.alloc(44)
  h.write('RIFF', 0)
  h.writeUInt32LE(36 + data.length, 4)
  h.write('WAVEfmt ', 8)
  h.writeUInt32LE(16, 16)
  h.writeUInt16LE(1, 20)
  h.writeUInt16LE(1, 22)
  h.writeUInt32LE(rate, 24)
  h.writeUInt32LE(rate * 2, 28)
  h.writeUInt16LE(2, 32)
  h.writeUInt16LE(16, 34)
  h.write('data', 36)
  h.writeUInt32LE(data.length, 40)
  const f = join(tempDir(), 'a.wav')
  writeFileSync(f, Buffer.concat([h, data]))
  return f
}
/** Speech-like tone with optional silent stretches [from, to) in seconds. */
const audio = (seconds: number, silent: [number, number][] = []): Float32Array => {
  const s = new Float32Array(seconds * 16000)
  for (let i = 0; i < s.length; i++) s[i] = 0.3 * Math.sin(i / 5)
  for (const [a, b] of silent) s.fill(0, a * 16000, b * 16000)
  return s
}

function fakeAsr() {
  const calls: { seconds: number; opts: Record<string, unknown> }[] = []
  const asr: AsrPipeline = async (a, opts) => {
    calls.push({ seconds: a.length / 16000, opts })
    return {
      text: ' hello world.',
      chunks: [
        { text: ' hello', timestamp: [0.5, 0.9] },
        { text: ' world.', timestamp: [1.0, 1.4] },
      ],
    }
  }
  return { asr, calls }
}

describe('modelFor', () => {
  it('uses the English model by default and for English', () => {
    expect(modelFor(undefined)).toEqual({ model: 'Xenova/whisper-base.en', multilingual: false })
    expect(modelFor('en-AU').multilingual).toBe(false)
  })
  it('uses the multilingual model for other languages', () => {
    expect(modelFor('es')).toEqual({ model: 'Xenova/whisper-base', multilingual: true })
  })
  it('respects an override', () => {
    expect(modelFor('en', 'Xenova/whisper-small.en')).toEqual({
      model: 'Xenova/whisper-small.en',
      multilingual: false,
    })
    expect(modelFor('en', 'Xenova/whisper-small').multilingual).toBe(true)
  })
})

describe('WhisperTranscriber (fake model)', () => {
  it('transcribes each chunk and maps word times into source time', async () => {
    const { asr, calls } = fakeAsr()
    const t = new WhisperTranscriber({ load: async () => asr })
    const tr = await t.transcribe(wav(audio(40, [[21, 21.5]])), 'med_1', {})
    expect(calls).toHaveLength(2)
    expect(calls[0]!.opts).toEqual({ return_timestamps: 'word' })
    const cut = calls[0]!.seconds
    expect(tr.words.map((w) => w.text)).toEqual(['hello', 'world.', 'hello', 'world.'])
    expect(tr.words[2]!.start).toBeCloseTo(cut + 0.5, 3)
    expect(tr.segments).toHaveLength(2)
    expect(tr).toMatchObject({ mediaId: 'med_1', language: 'en', model: 'Xenova/whisper-base.en' })
  })

  it('skips silent chunks instead of letting Whisper invent words', async () => {
    const { asr, calls } = fakeAsr()
    const t = new WhisperTranscriber({ load: async () => asr })
    const tr = await t.transcribe(wav(audio(40, [[0, 25]])), 'm', {})
    expect(calls).toHaveLength(1)
    expect(tr.words[0]!.start).toBeGreaterThan(14) // first chunk (silence) skipped
  })

  it('passes language and task to multilingual models only', async () => {
    const { asr, calls } = fakeAsr()
    const t = new WhisperTranscriber({ load: async () => asr })
    await t.transcribe(wav(audio(2)), 'm', { language: 'es' })
    expect(calls[0]!.opts).toEqual({ return_timestamps: 'word', task: 'transcribe', language: 'es' })
  })

  it('reports loading and transcribing progress', async () => {
    const { asr } = fakeAsr()
    const events: TranscribeProgress[] = []
    const t = new WhisperTranscriber({
      load: async (_m, onProgress) => {
        onProgress(0.5)
        return asr
      },
    })
    await t.transcribe(wav(audio(40)), 'm', { onProgress: (p) => events.push(p) })
    const stages = events.map((e) => `${e.stage}:${e.progress}`)
    expect(stages).toContain('loading-model:0.5')
    expect(stages.at(-1)).toBe('transcribing:1')
  })

  it('loads the model once, and again after a failed load', async () => {
    const { asr } = fakeAsr()
    const load = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(asr)
    const t = new WhisperTranscriber({ load })
    const f = wav(audio(1))
    await expect(t.transcribe(f, 'm', {})).rejects.toThrow('offline')
    await t.transcribe(f, 'm', {})
    await t.transcribe(f, 'm', {})
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('stops between chunks when cancelled', async () => {
    const ac = new AbortController()
    let n = 0
    const asr: AsrPipeline = async () => {
      if (++n === 1) ac.abort()
      return { text: '', chunks: [] }
    }
    const t = new WhisperTranscriber({ load: async () => asr })
    await expect(t.transcribe(wav(audio(70)), 'm', { signal: ac.signal })).rejects.toBeInstanceOf(AbortError)
    expect(n).toBe(1)
  })

  it('refuses audio that is not 16 kHz', async () => {
    const t = new WhisperTranscriber({ load: async () => fakeAsr().asr })
    await expect(t.transcribe(wav(new Float32Array(100), 8000), 'm', {})).rejects.toThrow(/16 kHz/)
  })
})
