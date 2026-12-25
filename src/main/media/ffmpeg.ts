import { spawn } from 'node:child_process'

export interface RunOptions {
  signal?: AbortSignal
  /** Called with each chunk of stdout. When set, stdout is NOT buffered (use for big raw streams). */
  onStdout?: (chunk: Buffer) => void
  /** Called with each line of stderr (ffmpeg writes progress there). */
  onStderrLine?: (line: string) => void
  env?: NodeJS.ProcessEnv
}

export interface RunResult {
  stdout: Buffer
  stderr: string
}

export class ToolError extends Error {
  constructor(
    message: string,
    readonly code: number | null,
    readonly stderr: string,
  ) {
    super(message)
    this.name = 'ToolError'
  }
}

export class AbortError extends Error {
  constructor(message = 'Cancelled') {
    super(message)
    this.name = 'AbortError'
  }
}

/** Keep only the tail of stderr so a chatty ffmpeg can't eat memory. */
const STDERR_LIMIT = 16_000

/**
 * Run a command-line tool (ffmpeg, ffprobe, say, powershell, espeak-ng) without a shell, so file names and
 * text are never interpreted. Rejects with ToolError on a non-zero exit and AbortError when the signal fires.
 */
export function runTool(bin: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) return reject(new AbortError())
    const child = spawn(bin, args, { windowsHide: true, env: opts.env ?? process.env })
    const out: Buffer[] = []
    let stderr = ''
    let lineBuf = ''
    let settled = false
    const finish = (fn: () => void): void => {
      if (settled) return
      settled = true
      opts.signal?.removeEventListener('abort', onAbort)
      fn()
    }
    const onAbort = (): void => {
      child.kill('SIGKILL')
      finish(() => reject(new AbortError()))
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout.on('data', (chunk: Buffer) => {
      if (opts.onStdout) opts.onStdout(chunk)
      else out.push(chunk)
    })
    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      stderr = (stderr + text).slice(-STDERR_LIMIT)
      if (opts.onStderrLine) {
        lineBuf += text
        const lines = lineBuf.split(/\r?\n|\r/)
        lineBuf = lines.pop() ?? ''
        for (const l of lines) if (l) opts.onStderrLine(l)
      }
    })
    child.on('error', (err) => finish(() => reject(err)))
    child.on('close', (code) => {
      if (opts.onStderrLine && lineBuf) opts.onStderrLine(lineBuf)
      finish(() => {
        if (code === 0) resolve({ stdout: Buffer.concat(out), stderr })
        else {
          const last = stderr.trim().split(/\r?\n/).slice(-3).join(' | ')
          reject(new ToolError(`${bin} exited with code ${code}: ${last}`, code, stderr))
        }
      })
    })
  })
}

/** Run at most `n` tasks at a time (ffmpeg jobs are CPU heavy; importing 20 clips shouldn't start 20 encoders). */
export function createLimiter(n: number): <T>(task: () => Promise<T>) => Promise<T> {
  let active = 0
  const queue: (() => void)[] = []
  const next = (): void => {
    if (active >= n) return
    const start = queue.shift()
    if (start) {
      active++
      start()
    }
  }
  return <T>(task: () => Promise<T>) =>
    new Promise<T>((resolve, reject) => {
      queue.push(() => {
        task()
          .then(resolve, reject)
          .finally(() => {
            active--
            next()
          })
      })
      next()
    })
}

/** Parse ffmpeg's `time=00:01:02.50` progress field into seconds. */
export function parseFfmpegTime(line: string): number | null {
  const m = /time=(-?)(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(line)
  if (!m || m[1]) return null
  return Number(m[2]) * 3600 + Number(m[3]) * 60 + Number(m[4])
}
