import { spawn } from 'node:child_process'
import type { Envelope } from '@shared/analysis'

export type AudioLevels = {
  /** Quiet end of the file: 5th percentile of 50 ms RMS windows (dBFS). */
  noiseFloorDb: number
  /** Median window level (dBFS). */
  medianDb: number
  /** Loud end: 90th percentile (dBFS). */
  speechDb: number
  windows: number
  /** Loudness every 10 ms (dBFS), used to move transcript-based cut edges into the quietest spot. */
  envelope: Envelope
}

const RATE = 16000
const WINDOW = 0.05
const FINE = 0.01
const toDb = (rms: number): number => (rms > 0 ? Math.round(20 * Math.log10(rms) * 10) / 10 : -120)

const percentile = (sorted: readonly number[], p: number): number =>
  sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))]!

/** Collects RMS levels of consecutive 50 ms windows from 16-bit samples, fed in any chunk sizes. */
export class WindowMeter {
  private readonly size: number
  private sum = 0
  private n = 0
  private readonly dbs: number[] = []
  private carry: number | null = null
  private readonly fineSize: number
  private fineSum = 0
  private fineN = 0
  private readonly fine: number[] = []

  constructor(rate = RATE) {
    this.size = Math.max(1, Math.round(rate * WINDOW))
    this.fineSize = Math.max(1, Math.round(rate * FINE))
  }

  push(sample: number): void {
    const sq = sample * sample
    this.fineSum += sq
    if (++this.fineN === this.fineSize) {
      this.fine.push(toDb(Math.sqrt(this.fineSum / this.fineSize) / 32768))
      this.fineSum = 0
      this.fineN = 0
    }
    this.sum += sq
    if (++this.n === this.size) {
      this.dbs.push(toDb(Math.sqrt(this.sum / this.size) / 32768))
      this.sum = 0
      this.n = 0
    }
  }

  /** Little-endian s16 bytes; an odd trailing byte is kept for the next chunk. */
  pushBytes(buf: Buffer): void {
    let i = 0
    if (this.carry !== null && buf.length) {
      this.push(Buffer.from([this.carry, buf[0]!]).readInt16LE(0))
      this.carry = null
      i = 1
    }
    for (; i + 1 < buf.length; i += 2) this.push(buf.readInt16LE(i))
    if (i < buf.length) this.carry = buf[i]!
  }

  levels(): AudioLevels {
    const dbs = [...this.dbs].sort((a, b) => a - b)
    const envelope = { step: FINE, db: this.fine }
    if (!dbs.length) return { noiseFloorDb: -120, medianDb: -120, speechDb: -120, windows: 0, envelope }
    const r = (x: number): number => Math.round(x * 10) / 10
    return {
      noiseFloorDb: r(percentile(dbs, 0.05)),
      medianDb: r(percentile(dbs, 0.5)),
      speechDb: r(percentile(dbs, 0.9)),
      windows: dbs.length,
      envelope,
    }
  }
}

/** Levels of 16 kHz mono PCM. Pure, for tests. */
export function levelsFromPcm(pcm: Int16Array, rate = RATE): AudioLevels {
  const m = new WindowMeter(rate)
  for (const v of pcm) m.push(v)
  return m.levels()
}

/**
 * The silence threshold to use for this file. The setting is the starting point; in a noisy room, where
 * the background sits near or above it, nothing would ever count as silence, so the threshold rises to
 * a few dB above the measured noise floor (never closer than 10 dB to the loud end of the speech).
 * Quiet rooms keep the setting unchanged.
 */
export function pickThreshold(settingDb: number, lv: AudioLevels): number {
  if (lv.windows < 20) return settingDb
  const contrast = lv.speechDb - lv.noiseFloorDb
  if (contrast < 10) return settingDb // can't tell speech from room tone; don't guess
  const aboveFloor = lv.noiseFloorDb + Math.min(10, Math.max(6, contrast * 0.3))
  const ceiling = lv.speechDb - 10
  const auto = Math.min(aboveFloor, ceiling)
  return Math.round(Math.max(settingDb, auto) * 10) / 10
}

/** Decode the first audio stream to 16 kHz mono with ffmpeg and measure its levels. */
export function measureLevels(
  ffmpeg: string,
  inputPath: string,
  opts: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<AudioLevels> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new Error('Level measurement was cancelled'))
    const args = ['-hide_banner', '-nostats', '-nostdin', '-loglevel', 'error', '-i', inputPath]
    args.push('-map', '0:a:0', '-vn', '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-')
    const child = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    const meter = new WindowMeter()
    let err = ''
    let settled = false
    const done = (e: Error | null, v?: AudioLevels): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      if (e) reject(e)
      else resolve(v!)
    }
    const onAbort = (): void => {
      child.kill('SIGKILL')
      done(new Error('Level measurement was cancelled'))
    }
    const timer = setTimeout(
      () => {
        child.kill('SIGKILL')
        done(new Error('Level measurement timed out'))
      },
      opts.timeoutMs ?? 10 * 60_000,
    )
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    child.stdout.on('data', (c: Buffer) => meter.pushBytes(c))
    child.stderr.on('data', (c: Buffer) => (err = (err + c.toString()).slice(-2000)))
    child.on('error', (e) => done(e))
    child.on('close', (code) => {
      if (code !== 0) return done(new Error(`ffmpeg level pass exited with code ${code}: ${err.trim()}`))
      done(null, meter.levels())
    })
  })
}
