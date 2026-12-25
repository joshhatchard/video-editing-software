import { spawn } from 'node:child_process'
import type { TimeRange } from '@shared/schema'

export type SilenceDetectOptions = {
  /** Audio below this level counts as silence (dBFS). */
  thresholdDb: number
  /** Shortest silence ffmpeg reports (seconds). */
  minDuration: number
  /** Media duration, used to close a silence that runs to the end of the file. */
  duration?: number
  signal?: AbortSignal
  /** Give up after this long (ms). */
  timeoutMs?: number
}

/** ffmpeg arguments that decode only the first audio stream and print silences to stderr. */
export function buildSilenceDetectArgs(
  inputPath: string,
  opts: Pick<SilenceDetectOptions, 'thresholdDb' | 'minDuration'>,
): string[] {
  const d = Math.max(0.01, opts.minDuration)
  return [
    '-hide_banner',
    '-nostats',
    '-nostdin',
    '-i',
    inputPath,
    '-map',
    '0:a:0',
    '-vn',
    '-sn',
    '-dn',
    '-af',
    `silencedetect=noise=${opts.thresholdDb}dB:d=${d}`,
    '-f',
    'null',
    '-',
  ]
}

/**
 * Parse silencedetect's stderr lines:
 *   [silencedetect @ 0x…] silence_start: 1.0011
 *   [silencedetect @ 0x…] silence_end: 2.0045 | silence_duration: 1.0034
 * A start with no end runs to the end of the file (older ffmpeg builds don't print the final end).
 */
export function parseSilenceDetect(stderr: string, duration?: number): TimeRange[] {
  const out: TimeRange[] = []
  let open: number | null = null
  const re = /silence_(start|end):\s*(-?\d+(?:\.\d+)?(?:e[-+]?\d+)?)/gi
  for (const m of stderr.matchAll(re)) {
    const t = Math.max(0, Number(m[2]))
    if (!Number.isFinite(t)) continue
    if (m[1]!.toLowerCase() === 'start') open = t
    else if (open !== null) {
      if (t > open) out.push({ start: open, end: t })
      open = null
    }
  }
  if (open !== null && duration !== undefined && duration > open) out.push({ start: open, end: duration })
  return out.map((r) => ({
    start: Math.round(r.start * 1000) / 1000,
    end: Math.round((duration !== undefined ? Math.min(r.end, duration) : r.end) * 1000) / 1000,
  }))
}

/** Run ffmpeg silencedetect on a file. Rejects if ffmpeg fails, is aborted or times out. */
export function detectSilences(
  ffmpeg: string,
  inputPath: string,
  opts: SilenceDetectOptions,
): Promise<TimeRange[]> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new Error('Silence detection was cancelled'))
    const child = spawn(ffmpeg, buildSilenceDetectArgs(inputPath, opts), {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    })
    let stderr = ''
    let settled = false
    const finish = (err: Error | null, value?: TimeRange[]): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      opts.signal?.removeEventListener('abort', onAbort)
      if (err) reject(err)
      else resolve(value!)
    }
    const onAbort = (): void => {
      child.kill('SIGKILL')
      finish(new Error('Silence detection was cancelled'))
    }
    const timer = setTimeout(
      () => {
        child.kill('SIGKILL')
        finish(new Error('Silence detection timed out'))
      },
      opts.timeoutMs ?? 10 * 60_000,
    )
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
      // Keep memory bounded on very long files: only silence lines matter.
      if (stderr.length > 4_000_000)
        stderr = stderr
          .split('\n')
          .filter((l) => l.includes('silence_'))
          .join('\n')
    })
    child.on('error', (err) => finish(err))
    child.on('close', (code) => {
      if (code === 0) finish(null, parseSilenceDetect(stderr, opts.duration))
      else {
        const tail = stderr.trim().split('\n').slice(-3).join(' ')
        finish(new Error(`ffmpeg silencedetect exited with code ${code}: ${tail}`))
      }
    })
  })
}
