import { spawn } from 'node:child_process'
import { parseProgress } from './ffmpegArgs'

/** A running ffmpeg. `write`/`end` feed stdin (only when started with `stdin: true`). */
export interface FfmpegProcess {
  /** Resolves once ffmpeg has taken the bytes (waits for 'drain' when the pipe is full). */
  write(chunk: Uint8Array): Promise<void>
  /** Closes stdin so ffmpeg can finish the file. */
  end(): void
  /** Resolves when ffmpeg exits 0; rejects with its error output otherwise, or with AbortError on cancel. */
  done: Promise<void>
}

export interface RunFfmpegOptions {
  signal?: AbortSignal
  /** Pipe stdin for raw frames. */
  stdin?: boolean
  /** Seconds of output written, from `-progress pipe:1`. */
  onProgress?: (outTime: number) => void
}

export type RunFfmpeg = (args: string[], opts?: RunFfmpegOptions) => FfmpegProcess

export const abortError = (): Error => {
  const e = new Error('Export cancelled')
  e.name = 'AbortError'
  return e
}

const TAIL = 4000

/** Spawns ffmpeg. Killing on abort is immediate (SIGKILL) so a cancelled export frees the CPU at once. */
export function createFfmpegRunner(ffmpegPath: string): RunFfmpeg {
  return (args, opts = {}) => {
    const child = spawn(ffmpegPath, args, {
      stdio: [opts.stdin ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stderr = ''
    let aborted = false
    let exited = false
    child.stderr?.setEncoding('utf8')
    child.stderr?.on('data', (d: string) => {
      stderr = (stderr + d).slice(-TAIL)
    })
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (d: string) => {
      const { outTime } = parseProgress(d)
      if (outTime !== undefined) opts.onProgress?.(outTime)
    })
    // A write after ffmpeg has died raises EPIPE on stdin; the exit code carries the real error.
    child.stdin?.on('error', () => undefined)

    const onAbort = (): void => {
      aborted = true
      if (!exited) child.kill('SIGKILL')
    }
    if (opts.signal?.aborted) onAbort()
    else opts.signal?.addEventListener('abort', onAbort, { once: true })

    const done = new Promise<void>((resolve, reject) => {
      child.on('error', (err) => reject(err))
      child.on('close', (code, sig) => {
        exited = true
        opts.signal?.removeEventListener('abort', onAbort)
        if (aborted) reject(abortError())
        else if (code === 0) resolve()
        else reject(new Error(`ffmpeg failed (${code ?? sig}): ${stderr.trim() || 'no error output'}`))
      })
    })
    // Callers always await `done`, but don't let an early rejection go unhandled meanwhile.
    done.catch(() => undefined)

    return {
      done,
      end: () => child.stdin?.end(),
      write: (chunk) =>
        new Promise<void>((resolve, reject) => {
          const stdin = child.stdin
          if (!stdin || stdin.destroyed || exited) {
            reject(aborted ? abortError() : new Error(`ffmpeg stopped: ${stderr.trim()}`))
            return
          }
          if (stdin.write(chunk)) resolve()
          else {
            const cleanup = (): void => {
              stdin.off('drain', onDrain)
              child.off('close', onClose)
            }
            const onDrain = (): void => {
              cleanup()
              resolve()
            }
            const onClose = (): void => {
              cleanup()
              reject(aborted ? abortError() : new Error(`ffmpeg stopped: ${stderr.trim()}`))
            }
            stdin.once('drain', onDrain)
            child.once('close', onClose)
          }
        }),
    }
  }
}
