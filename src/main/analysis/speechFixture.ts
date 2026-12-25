import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Transcript, Word } from '@shared/schema'

/**
 * Test-only: builds a speech WAV we own from espeak-ng, word by word, so the true time of every word is
 * known. Lets the analysis be tuned and tested on real audio (energy, room tone, quiet words) with a
 * ground-truth transcript, without Whisper. Never imported by the app.
 */
export type SpeechSeg =
  | {
      word: string
      /** Whether the word should survive the auto-cut. */
      keep: boolean
      /** Whisper drops many "um"s: leave the word out of the transcript but keep it in the audio. */
      transcribed?: boolean
      /** Spoken quietly (dB change). */
      gainDb?: number
    }
  | { pause: number }

export type SpeechFixture = {
  wavPath: string
  duration: number
  /** What a transcriber would return (transcribed words only), optionally with timing jitter. */
  transcript: Transcript
  /** Every spoken word with its exact timing and whether it should be kept. */
  truth: (Word & { keep: boolean; transcribed: boolean })[]
}

const RATE = 16000

export function hasEspeak(): boolean {
  try {
    execFileSync('espeak-ng', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

/** Mulberry32: small seeded PRNG so fixtures are identical on every run. */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function readPcm(wavPath: string): Int16Array {
  const buf = readFileSync(wavPath)
  let off = 12
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4)
    const size = buf.readUInt32LE(off + 4)
    if (id === 'data') {
      const data = buf.subarray(off + 8, off + 8 + Math.min(size, buf.length - off - 8))
      return new Int16Array(data.buffer.slice(data.byteOffset, data.byteOffset + (data.length & ~1)))
    }
    off += 8 + size + (size & 1)
  }
  throw new Error(`no data chunk in ${wavPath}`)
}

function writeWav(path: string, pcm: Int16Array): void {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + pcm.length * 2, 4)
  header.write('WAVEfmt ', 8, 'ascii')
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(RATE, 24)
  header.writeUInt32LE(RATE * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(pcm.length * 2, 40)
  writeFileSync(path, Buffer.concat([header, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)]))
}

/** Synthesize one word with espeak-ng, resample to 16 kHz mono and trim its own leading/trailing silence. */
function wordPcm(ffmpeg: string, dir: string, word: string, voice: string, wpm: number): Int16Array {
  const safe = word.replace(/[^a-z0-9]+/gi, '_').toLowerCase() || 'w'
  const raw = join(dir, `${safe}-${voice}-${wpm}.raw.wav`)
  const out = join(dir, `${safe}-${voice}-${wpm}.wav`)
  if (!existsSync(out)) {
    execFileSync('espeak-ng', ['-v', voice, '-s', String(wpm), '-w', raw, word.replace(/[-,.…]+$/, '')])
    const trim = 'silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.01'
    execFileSync(ffmpeg, [
      '-y',
      '-loglevel',
      'error',
      '-i',
      raw,
      '-af',
      `${trim},areverse,${trim},areverse`,
      '-ar',
      String(RATE),
      '-ac',
      '1',
      '-c:a',
      'pcm_s16le',
      out,
    ])
  }
  return readPcm(out)
}

/**
 * Build the fixture. Words follow each other with `wordGap` (plus a little seeded variation) unless a
 * pause segment says otherwise. Room tone is white noise at `noiseDb` dBFS.
 */
export function buildSpeech(
  ffmpeg: string,
  dir: string,
  name: string,
  segs: SpeechSeg[],
  opts: {
    noiseDb?: number
    wordGap?: number
    voice?: string
    wpm?: number
    /** Max transcript timing error (seconds), as a real transcriber has. */
    jitter?: number
    /** Whisper-style: each transcribed word runs on until the next one starts (pauses absorbed). */
    contiguous?: boolean
    seed?: number
    mediaId?: string
  } = {},
): SpeechFixture {
  mkdirSync(dir, { recursive: true })
  const rand = prng(opts.seed ?? 7)
  const voice = opts.voice ?? 'en-us'
  const wpm = opts.wpm ?? 170
  const wordGap = opts.wordGap ?? 0.06
  const pieces: { pcm: Int16Array; at: number }[] = []
  const truth: SpeechFixture['truth'] = []
  let t = 0
  let pending: number | null = null
  for (const seg of segs) {
    if ('pause' in seg) {
      pending = (pending ?? 0) + seg.pause
      continue
    }
    if (truth.length) t += pending ?? wordGap * (0.6 + 0.8 * rand())
    else if (pending !== null) t += pending
    pending = null
    let pcm = wordPcm(ffmpeg, dir, seg.word, voice, wpm)
    if (seg.gainDb) {
      const g = Math.pow(10, seg.gainDb / 20)
      pcm = pcm.map((v) => Math.round(v * g))
    }
    const start = Math.round(t * 1000) / 1000
    const end = Math.round((t + pcm.length / RATE) * 1000) / 1000
    pieces.push({ pcm, at: Math.round(start * RATE) })
    truth.push({ text: seg.word, start, end, keep: seg.keep, transcribed: seg.transcribed ?? true })
    t = end
  }
  const duration = Math.round((t + (pending ?? 0)) * 1000) / 1000
  const total = new Float32Array(Math.ceil(duration * RATE) + 1)
  const noiseAmp = Math.pow(10, (opts.noiseDb ?? -60) / 20) * 32767 * Math.sqrt(3)
  for (let i = 0; i < total.length; i++) total[i] = (rand() * 2 - 1) * noiseAmp
  for (const p of pieces) for (let i = 0; i < p.pcm.length; i++) total[p.at + i]! += p.pcm[i]!
  const pcm = Int16Array.from(total, (v) => Math.max(-32768, Math.min(32767, Math.round(v))))
  const wavPath = join(dir, `${name}.wav`)
  writeWav(wavPath, pcm)

  const jitter = opts.jitter ?? 0
  const j = (): number => (rand() * 2 - 1) * jitter
  const words: Word[] = truth
    .filter((w) => w.transcribed)
    .map((w) => {
      const start = Math.max(0, Math.round((w.start + j()) * 1000) / 1000)
      const end = Math.max(start + 0.05, Math.round((w.end + j()) * 1000) / 1000)
      return { text: w.text, start, end, confidence: 0.9 }
    })
  if (opts.contiguous) {
    for (let i = 0; i + 1 < words.length; i++)
      words[i]!.end = Math.max(words[i]!.start + 0.05, words[i + 1]!.start)
  }
  return {
    wavPath,
    duration,
    truth,
    transcript: {
      mediaId: opts.mediaId ?? 'med_speech',
      language: 'en',
      model: 'ground-truth',
      words,
      segments: [],
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  }
}

/** Parse a compact script: `*word` = should be cut, `(um)` = in audio but not transcribed (and cut), `[0.8]` = pause, `_word` = quiet (-14 dB). */
export function script(text: string): SpeechSeg[] {
  const out: SpeechSeg[] = []
  for (const tok of text.trim().split(/\s+/)) {
    const pause = /^\[(\d+(?:\.\d+)?)\]$/.exec(tok)
    if (pause) {
      out.push({ pause: Number(pause[1]) })
      continue
    }
    const untranscribed = /^\((.+)\)$/.exec(tok)
    if (untranscribed) {
      out.push({ word: untranscribed[1]!, keep: false, transcribed: false })
      continue
    }
    let word = tok
    let keep = true
    let gainDb: number | undefined
    if (word.startsWith('*')) {
      keep = false
      word = word.slice(1)
    }
    if (word.startsWith('_')) {
      gainDb = -14
      word = word.slice(1)
    }
    out.push({ word, keep, ...(gainDb ? { gainDb } : {}) })
  }
  return out
}
