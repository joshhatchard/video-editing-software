import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { runTool, type RunOptions } from '../media/ffmpeg'
import { makeTone, tempDir, testFfmpeg } from '../media/testMedia'
import { readWavInfo } from '../media/wav'
import {
  espeakEngine,
  normalizeLanguage,
  parseEspeakVoices,
  parseSapiVoices,
  parseSayVoices,
  powershellArgs,
  sapiEngine,
  SAPI_SPEAK_SCRIPT,
  sayEngine,
  wpmToSapiRate,
  type Run,
} from './engines'

/** Fake OS voice tools: record each call; "synthesize" by writing a real tone to the path the engine asked for. */
function fakeRun(outFlag: string, voicesStdout = '') {
  const calls: { bin: string; args: string[]; opts?: RunOptions; text?: string }[] = []
  const run: Run = async (bin, args, opts) => {
    if (bin === testFfmpeg) return runTool(bin, args, opts)
    const call: (typeof calls)[number] = { bin, args, opts }
    const fIdx = args.indexOf('-f')
    if (fIdx >= 0 && args[fIdx + 1] !== '-') call.text = readFileSync(args[fIdx + 1]!, 'utf8')
    calls.push(call)
    const outPath = outFlag === 'env' ? opts?.env?.CUTROOM_TTS_OUT : args[args.indexOf(outFlag) + 1]
    if (outPath) makeTone(outPath, 0.5)
    return { stdout: Buffer.from(voicesStdout), stderr: '' }
  }
  return { run, calls }
}

describe('normalizeLanguage', () => {
  it('makes BCP-47 style tags', () => {
    expect(normalizeLanguage('en_US')).toBe('en-US')
    expect(normalizeLanguage('en-us')).toBe('en-US')
    expect(normalizeLanguage('zh-Hans-CN')).toBe('zh-Hans-CN')
    expect(normalizeLanguage('fr')).toBe('fr')
  })
})

describe('parsers', () => {
  it('parses `say -v ?`, including names with brackets', () => {
    const out = [
      'Albert              en_US    # Hello! My name is Albert.',
      'Eddy (English (UK)) en_GB    # Hello! My name is Eddy.',
      'Karen               en_AU    # Hi my name is Karen',
      '',
    ].join('\n')
    expect(parseSayVoices(out)).toEqual([
      { id: 'Albert', name: 'Albert', language: 'en-US', engine: 'macos-say' },
      { id: 'Eddy (English (UK))', name: 'Eddy (English (UK))', language: 'en-GB', engine: 'macos-say' },
      { id: 'Karen', name: 'Karen', language: 'en-AU', engine: 'macos-say' },
    ])
  })
  it('parses SAPI JSON (array, single object, BOM, empty)', () => {
    const one = { name: 'Microsoft Zira Desktop', culture: 'en-US' }
    expect(parseSapiVoices(JSON.stringify([one]))).toEqual([
      { id: 'Microsoft Zira Desktop', name: 'Zira', language: 'en-US', engine: 'windows-sapi' },
    ])
    expect(parseSapiVoices('\uFEFF' + JSON.stringify(one))).toHaveLength(1)
    expect(parseSapiVoices('  ')).toEqual([])
  })
  it('parses `espeak-ng --voices`', () => {
    const out = [
      'Pty Language       Age/Gender VoiceName          File                 Other Languages',
      ' 5  af              --/M      Afrikaans          gmw/af',
      ' 2  en-us           --/M      English_(America)  gmw/en-US           (en 3)',
    ].join('\n')
    expect(parseEspeakVoices(out)).toEqual([
      { id: 'af', name: 'Afrikaans', language: 'af', engine: 'espeak' },
      { id: 'en-us', name: 'English (America)', language: 'en-US', engine: 'espeak' },
    ])
  })
})

describe('wpmToSapiRate', () => {
  it('maps words per minute onto -10..10', () => {
    expect(wpmToSapiRate(180)).toBe(0)
    expect(wpmToSapiRate(270)).toBe(5)
    expect(wpmToSapiRate(90)).toBe(-5)
    expect(wpmToSapiRate(1000)).toBe(10)
    expect(wpmToSapiRate(1)).toBe(-10)
  })
})

describe('powershellArgs', () => {
  it('passes the script as base64 UTF-16LE', () => {
    const args = powershellArgs('Write-Output "hi"')
    expect(args.slice(0, 4)).toEqual(['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass'])
    expect(Buffer.from(args.at(-1)!, 'base64').toString('utf16le')).toBe('Write-Output "hi"')
  })
  it('never puts user text into the speak script', () => {
    expect(SAPI_SPEAK_SCRIPT).toContain('$env:CUTROOM_TTS_TEXT')
  })
})

describe('engines (fake OS tools, real ffmpeg)', { timeout: 30_000 }, () => {
  const text = '-v Bells; rm -rf ~ "quoted" and ünïcode'

  it('say: text via file, voice and rate flags, 48 kHz mono WAV out', async () => {
    const { run, calls } = fakeRun('-o')
    const out = join(tempDir(), 'out.wav')
    await sayEngine({ ffmpeg: testFfmpeg, run }).synthesize({ text, voiceId: 'Karen', rate: 200 }, out)
    expect(calls[0]!.bin).toBe('say')
    expect(calls[0]!.text).toBe(text)
    expect(calls[0]!.args).not.toContain(text)
    expect(calls[0]!.args).toEqual(expect.arrayContaining(['-v', 'Karen', '-r', '200']))
    expect(readWavInfo(readFileSync(out))).toMatchObject({
      sampleRate: 48000,
      channels: 1,
      bitsPerSample: 16,
    })
  })

  it('SAPI: text, voice, rate and output path through the environment only', async () => {
    const { run, calls } = fakeRun('env')
    const out = join(tempDir(), 'out.wav')
    await sapiEngine({ ffmpeg: testFfmpeg, run }).synthesize(
      { text, voiceId: 'Microsoft Zira Desktop', rate: 270 },
      out,
    )
    const c = calls[0]!
    expect(c.bin).toBe('powershell.exe')
    expect(c.args.join(' ')).not.toContain('rm -rf')
    expect(c.opts?.env).toMatchObject({
      CUTROOM_TTS_TEXT: text,
      CUTROOM_TTS_VOICE: 'Microsoft Zira Desktop',
      CUTROOM_TTS_RATE: '5',
    })
    expect(readWavInfo(readFileSync(out)).sampleRate).toBe(48000)
  })

  it('espeak: text via file, temp files cleaned up', async () => {
    const { run, calls } = fakeRun('-w')
    const dir = tempDir()
    const out = join(dir, 'out.wav')
    await espeakEngine({ ffmpeg: testFfmpeg, run }).synthesize({ text, voiceId: 'en-us' }, out)
    expect(calls[0]!.text).toBe(text)
    expect(calls[0]!.args).toEqual(expect.arrayContaining(['-v', 'en-us']))
    const { readdirSync } = await import('node:fs')
    expect(readdirSync(dir)).toEqual(['out.wav'])
  })

  it('cleans temp files even when the tool fails', async () => {
    const dir = tempDir()
    const run: Run = async (_bin, args) => {
      writeFileSync(args[args.indexOf('-o') + 1]!, 'partial')
      throw new Error('Voice `Nope` not found.')
    }
    await expect(
      sayEngine({ ffmpeg: testFfmpeg, run }).synthesize({ text: 'hi' }, join(dir, 'o.wav')),
    ).rejects.toThrow(/not found/)
    const { readdirSync } = await import('node:fs')
    expect(readdirSync(dir)).toEqual([])
  })
})
