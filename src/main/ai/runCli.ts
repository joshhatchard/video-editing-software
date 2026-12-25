import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process'

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildProcess

export interface RunCliOptions {
  command: string
  args: string[]
  /** Written to stdin, then stdin is closed. */
  input?: string
  cwd: string
  env?: NodeJS.ProcessEnv
  signal?: AbortSignal
  /** Kill the run after this long. Default 10 minutes. */
  timeoutMs?: number
  /** Called for each complete stdout line (JSONL streams). */
  onLine?: (line: string) => void
  spawn?: SpawnFn
}

export interface RunCliResult {
  code: number | null
  signal: NodeJS.Signals | null
  stdout: string
  stderr: string
  aborted: boolean
  timedOut: boolean
}

/**
 * Spawn a CLI, stream stdout line by line, and stop it politely on abort: SIGINT first (Claude Code
 * ends the turn cleanly on SIGINT, SIGTERM leaves it half done), then SIGTERM, then SIGKILL.
 * Never throws for a non-zero exit; callers decide what an exit code means.
 */
export function runCli(opts: RunCliOptions): Promise<RunCliResult> {
  const spawn = opts.spawn ?? nodeSpawn
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      resolve({ code: null, signal: null, stdout: '', stderr: '', aborted: true, timedOut: false })
      return
    }
    const windowsScript = process.platform === 'win32' && /\.(cmd|bat)$/i.test(opts.command)
    let child: ChildProcess
    try {
      child = windowsScript
        ? spawn(quoteWin(opts.command), opts.args.map(quoteWin), {
            cwd: opts.cwd,
            env: opts.env,
            shell: true,
            windowsHide: true,
          })
        : spawn(opts.command, opts.args, { cwd: opts.cwd, env: opts.env, windowsHide: true })
    } catch (err) {
      reject(err)
      return
    }

    let stdout = ''
    let stderr = ''
    let pending = ''
    let aborted = false
    let timedOut = false
    const timers: NodeJS.Timeout[] = []

    const stop = (): void => {
      if (child.exitCode !== null || child.signalCode !== null) return
      child.kill('SIGINT')
      timers.push(setTimeout(() => child.kill('SIGTERM'), 3000))
      timers.push(setTimeout(() => child.kill('SIGKILL'), 6000))
    }
    const onAbort = (): void => {
      aborted = true
      stop()
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })
    timers.push(
      setTimeout(
        () => {
          timedOut = true
          stop()
        },
        opts.timeoutMs ?? 10 * 60_000,
      ),
    )

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk
      if (!opts.onLine) return
      pending += chunk
      let nl: number
      while ((nl = pending.indexOf('\n')) >= 0) {
        const line = pending.slice(0, nl).trim()
        pending = pending.slice(nl + 1)
        if (line) opts.onLine(line)
      }
    })
    child.stderr?.on('data', (chunk: string) => {
      // Keep the tail only; some CLIs are chatty on stderr.
      stderr = (stderr + chunk).slice(-20_000)
    })
    child.on('error', (err) => {
      cleanup()
      reject(err)
    })
    child.on('close', (code, signal) => {
      if (opts.onLine && pending.trim()) opts.onLine(pending.trim())
      cleanup()
      resolve({ code, signal, stdout, stderr, aborted, timedOut })
    })

    function cleanup(): void {
      for (const t of timers) clearTimeout(t)
      opts.signal?.removeEventListener('abort', onAbort)
    }

    if (child.stdin) {
      child.stdin.on('error', () => {
        /* the CLI may exit before reading stdin; the exit code tells the story */
      })
      child.stdin.end(opts.input ?? '')
    }
  })
}

/** Quote one argument for cmd.exe (only used for .cmd/.bat shims on Windows). */
export function quoteWin(arg: string): string {
  if (arg === '') return '""'
  if (!/[\s"&|<>^%!()]/.test(arg)) return arg
  return `"${arg.replace(/"/g, '""').replace(/%/g, '"%"')}"`
}

/** Parse one JSONL line, or undefined when it isn't JSON (CLIs sometimes print warnings to stdout). */
export function parseJsonLine(line: string): Record<string, unknown> | undefined {
  if (!line.startsWith('{')) return undefined
  try {
    const v: unknown = JSON.parse(line)
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
