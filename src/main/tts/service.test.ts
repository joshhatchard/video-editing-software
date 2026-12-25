import { existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { TtsVoice } from '@shared/schema'
import { makeTone, tempDir, testFfmpeg } from '../media/testMedia'
import { createTtsService, MAX_TTS_CHARS, ttsFileName } from './service'
import type { TtsEngine } from './types'

const voices: TtsVoice[] = [{ id: 'Karen', name: 'Karen', language: 'en-AU', engine: 'macos-say' }]

function fakeEngine(over: Partial<TtsEngine> = {}) {
  const synthesize = vi.fn(async (_req, outPath: string) => {
    makeTone(outPath, 0.75)
    return { path: outPath, duration: 0 }
  })
  const engine: TtsEngine = { id: 'macos-say', voices: vi.fn(async () => voices), synthesize, ...over }
  return { engine, synthesize }
}

let lastOutDir = ''
const service = (engine: TtsEngine) => {
  lastOutDir = join(tempDir(), 'tts')
  return createTtsService({ platform: 'darwin', ffmpeg: testFfmpeg, outDir: lastOutDir, engine })
}

describe('ttsFileName', () => {
  it('is stable for the same request and differs otherwise', () => {
    const a = ttsFileName('macos-say', { text: 'hi', voiceId: 'Karen' })
    expect(a).toMatch(/^voice-[0-9a-f]{16}\.wav$/)
    expect(ttsFileName('macos-say', { text: 'hi', voiceId: 'Karen' })).toBe(a)
    expect(ttsFileName('macos-say', { text: 'hi', voiceId: 'Karen', rate: 200 })).not.toBe(a)
    expect(ttsFileName('espeak', { text: 'hi', voiceId: 'Karen' })).not.toBe(a)
  })
})

describe('TTS service', { timeout: 30_000 }, () => {
  it('speaks and returns the WAV path and its duration', async () => {
    const { engine } = fakeEngine()
    const r = await service(engine).speak({ text: '  Hello there  ', voiceId: 'Karen' })
    expect(existsSync(r.path)).toBe(true)
    expect(r.duration).toBeCloseTo(0.75, 1)
    expect(engine.synthesize).toHaveBeenCalledWith(
      { text: 'Hello there', voiceId: 'Karen' },
      expect.any(String),
    )
  })

  it('reuses the file for the same line, and shares in-flight work', async () => {
    const { engine, synthesize } = fakeEngine()
    const s = service(engine)
    const [a, b] = await Promise.all([s.speak({ text: 'Same line' }), s.speak({ text: 'Same line' })])
    const c = await s.speak({ text: 'Same line' })
    expect(a.path).toBe(b.path)
    expect(c.path).toBe(a.path)
    expect(synthesize).toHaveBeenCalledTimes(1)
    expect(statSync(c.path).size).toBeGreaterThan(44)
  })

  it('rejects unknown voices with where to install them', async () => {
    const { engine } = fakeEngine()
    await expect(service(engine).speak({ text: 'hi', voiceId: 'Siri' })).rejects.toThrow(
      /"Siri" isn't installed.*Spoken Content/,
    )
  })

  it('rejects empty and very long text', async () => {
    const { engine } = fakeEngine()
    const s = service(engine)
    await expect(s.speak({ text: '   ' })).rejects.toThrow()
    await expect(s.speak({ text: 'a'.repeat(MAX_TTS_CHARS + 1) })).rejects.toThrow(/split it/)
  })

  it('wraps engine failures and leaves no partial file', async () => {
    const { engine } = fakeEngine({
      synthesize: async (_r, out) => {
        makeTone(out, 0.1)
        throw new Error('boom')
      },
    })
    const s = service(engine)
    await expect(s.speak({ text: 'x' })).rejects.toThrow(/Couldn't make the voiceover with macos-say: boom/)
    expect(readdirSync(lastOutDir)).toEqual([])
  })

  it('lists voices once, and returns [] (retrying later) when the engine is missing', async () => {
    const { engine } = fakeEngine()
    const s = service(engine)
    await s.voices()
    await s.voices()
    expect(engine.voices).toHaveBeenCalledTimes(1)

    let calls = 0
    const broken = fakeEngine({
      voices: async () => {
        calls++
        throw new Error('spawn espeak-ng ENOENT')
      },
    }).engine
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const s2 = service(broken)
    expect(await s2.voices()).toEqual([])
    expect(await s2.voices()).toEqual([])
    expect(calls).toBe(2)
    warn.mockRestore()
  })
})
