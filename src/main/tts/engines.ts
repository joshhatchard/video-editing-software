import { randomUUID } from 'node:crypto'
import { rm, writeFile } from 'node:fs/promises'
import type { TtsVoice } from '@shared/schema'
import { runTool } from '../media/ffmpeg'
import type { TtsEngine } from './types'

export type Run = typeof runTool

export interface EngineDeps {
  ffmpeg: string
  run?: Run
}

/** 'en_US' / 'en-us' → 'en-US'. */
export function normalizeLanguage(code: string): string {
  const [lang = '', ...rest] = code.replace(/_/g, '-').split('-')
  const region = rest.map((r) => (r.length === 2 ? r.toUpperCase() : r)).join('-')
  return region ? `${lang.toLowerCase()}-${region}` : lang.toLowerCase()
}

/** Every engine's raw output becomes the same 48 kHz mono 16-bit WAV, ready for the timeline and the mixer. */
export function toWavArgs(input: string, output: string): string[] {
  return ['-y', '-v', 'error', '-i', input, '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', output]
}

const tmpNear = (outPath: string, ext: string): string => `${outPath}.${randomUUID().slice(0, 8)}${ext}`

async function withTemps<T>(paths: string[], fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } finally {
    await Promise.all(paths.map((p) => rm(p, { force: true })))
  }
}

// ---------- macOS `say` ----------

/** Parse `say -v ?` lines like `Eddy (English (UK)) en_GB    # Hello! My name is Eddy.` */
export function parseSayVoices(stdout: string): TtsVoice[] {
  const voices: TtsVoice[] = []
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^(.*?)\s+([a-z]{2,3}(?:[_-][A-Za-z0-9]+)*)\s+#/.exec(line)
    if (m?.[1] && m[2]) {
      voices.push({
        id: m[1].trim(),
        name: m[1].trim(),
        language: normalizeLanguage(m[2]),
        engine: 'macos-say',
      })
    }
  }
  return voices
}

export function sayEngine(deps: EngineDeps): TtsEngine {
  const run = deps.run ?? runTool
  return {
    id: 'macos-say',
    async voices() {
      const { stdout } = await run('say', ['-v', '?'])
      return parseSayVoices(stdout.toString('utf8'))
    },
    async synthesize(req, outPath) {
      // Text goes through a file, never argv, so text starting with "-" can't be read as an option.
      const textFile = tmpNear(outPath, '.txt')
      const aiff = tmpNear(outPath, '.aiff')
      return withTemps([textFile, aiff], async () => {
        await writeFile(textFile, req.text, 'utf8')
        const args = ['-o', aiff, '-f', textFile]
        if (req.voiceId) args.push('-v', req.voiceId)
        if (req.rate) args.push('-r', String(Math.round(req.rate)))
        await run('say', args)
        await run(deps.ffmpeg, toWavArgs(aiff, outPath))
        return { path: outPath, duration: 0 }
      })
    },
  }
}

// ---------- Windows SAPI (System.Speech via Windows PowerShell 5.1) ----------

/** Windows SAPI speaks at ~180 wpm at Rate 0; each step is roughly 10 %. Range is -10..10. */
export function wpmToSapiRate(wpm: number): number {
  return Math.max(-10, Math.min(10, Math.round((wpm / 180 - 1) * 10)))
}

export const SAPI_VOICES_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  $v = @($s.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object {
    [pscustomobject]@{ name = $_.VoiceInfo.Name; culture = $_.VoiceInfo.Culture.Name }
  })
  ConvertTo-Json -InputObject $v -Compress
} finally { $s.Dispose() }
`

/** Text, voice and output path come in through environment variables, so nothing user-typed is ever parsed as script. */
export const SAPI_SPEAK_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
try {
  if ($env:CUTROOM_TTS_VOICE) { $s.SelectVoice($env:CUTROOM_TTS_VOICE) }
  if ($env:CUTROOM_TTS_RATE) { $s.Rate = [int]$env:CUTROOM_TTS_RATE }
  $s.SetOutputToWaveFile($env:CUTROOM_TTS_OUT)
  $s.Speak($env:CUTROOM_TTS_TEXT)
} finally { $s.Dispose() }
`

/** -EncodedCommand takes base64 UTF-16LE, which sidesteps every quoting rule. */
export const powershellArgs = (script: string): string[] => [
  '-NoProfile',
  '-NonInteractive',
  '-ExecutionPolicy',
  'Bypass',
  '-EncodedCommand',
  Buffer.from(script, 'utf16le').toString('base64'),
]

export function parseSapiVoices(stdout: string): TtsVoice[] {
  const text = stdout.replace(/^\uFEFF/, '').trim()
  if (!text) return []
  const raw = JSON.parse(text) as { name?: string; culture?: string }[] | { name?: string; culture?: string }
  return (Array.isArray(raw) ? raw : [raw])
    .filter((v) => v.name)
    .map((v) => ({
      id: v.name!,
      name: v.name!.replace(/^Microsoft\s+/, '').replace(/\s+Desktop$/, ''),
      language: normalizeLanguage(v.culture || 'en-US'),
      engine: 'windows-sapi' as const,
    }))
}

export function sapiEngine(deps: EngineDeps): TtsEngine {
  const run = deps.run ?? runTool
  return {
    id: 'windows-sapi',
    async voices() {
      const { stdout } = await run('powershell.exe', powershellArgs(SAPI_VOICES_SCRIPT))
      return parseSapiVoices(stdout.toString('utf8'))
    },
    async synthesize(req, outPath) {
      const raw = tmpNear(outPath, '.wav')
      return withTemps([raw], async () => {
        await run('powershell.exe', powershellArgs(SAPI_SPEAK_SCRIPT), {
          env: {
            ...process.env,
            CUTROOM_TTS_TEXT: req.text,
            CUTROOM_TTS_VOICE: req.voiceId ?? '',
            CUTROOM_TTS_RATE: req.rate ? String(wpmToSapiRate(req.rate)) : '',
            CUTROOM_TTS_OUT: raw,
          },
        })
        await run(deps.ffmpeg, toWavArgs(raw, outPath))
        return { path: outPath, duration: 0 }
      })
    },
  }
}

// ---------- espeak-ng (Linux; dev and CI only) ----------

/** Parse `espeak-ng --voices`: ` 5  en-us  --/M  English_(America)  gmw/en-US  (en 3)` */
export function parseEspeakVoices(stdout: string): TtsVoice[] {
  return stdout
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.trim().split(/\s+/))
    .filter((cols) => cols.length >= 4 && cols[1] && cols[3])
    .map((cols) => ({
      id: cols[1]!,
      name: cols[3]!.replace(/_/g, ' '),
      language: normalizeLanguage(cols[1]!),
      engine: 'espeak' as const,
    }))
}

export function espeakEngine(deps: EngineDeps): TtsEngine {
  const run = deps.run ?? runTool
  return {
    id: 'espeak',
    async voices() {
      const { stdout } = await run('espeak-ng', ['--voices'])
      return parseEspeakVoices(stdout.toString('utf8'))
    },
    async synthesize(req, outPath) {
      const textFile = tmpNear(outPath, '.txt')
      const raw = tmpNear(outPath, '.wav')
      return withTemps([textFile, raw], async () => {
        await writeFile(textFile, req.text, 'utf8')
        const args = ['-w', raw, '-f', textFile]
        if (req.voiceId) args.push('-v', req.voiceId)
        if (req.rate) args.push('-s', String(Math.round(req.rate)))
        await run('espeak-ng', args)
        await run(deps.ffmpeg, toWavArgs(raw, outPath))
        return { path: outPath, duration: 0 }
      })
    },
  }
}

/** The built-in engine for this OS. On Linux without espeak-ng, voices() is empty and speak() explains why. */
export function engineFor(platform: NodeJS.Platform, deps: EngineDeps): TtsEngine {
  if (platform === 'darwin') return sayEngine(deps)
  if (platform === 'win32') return sapiEngine(deps)
  return espeakEngine(deps)
}
