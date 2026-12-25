import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { AiSettings } from '@shared/schema'
import type { SpawnFn } from './runCli'
import type { CliAdapterDeps } from './types'

/** What a fake CLI does for one spawn. Lines are written to stdout one by one. */
export interface FakeRun {
  stdout?: string[]
  stderr?: string
  code?: number
  /** Wait for a kill signal instead of exiting by itself. */
  hang?: boolean
}

export interface SpawnCall {
  command: string
  args: string[]
  stdin: string
  cwd?: string
  signals: string[]
}

/**
 * A stand-in for child_process.spawn used by adapter tests. Never runs a real CLI.
 * `script` is called per spawn with the args, so tests can answer differently per attempt.
 */
export function fakeSpawn(script: (args: string[], call: number) => FakeRun): {
  spawn: SpawnFn
  calls: SpawnCall[]
} {
  const calls: SpawnCall[] = []
  const spawn: SpawnFn = (command, args, options) => {
    const child = new EventEmitter() as ChildProcess & EventEmitter
    const stdout = new PassThrough()
    const stderr = new PassThrough()
    const stdin = new PassThrough()
    const call: SpawnCall = { command, args: [...args], stdin: '', cwd: options.cwd?.toString(), signals: [] }
    calls.push(call)
    Object.assign(child, { stdout, stderr, stdin, exitCode: null, signalCode: null })
    const run = script([...args], calls.length - 1)
    const finish = (code: number | null, signal: NodeJS.Signals | null): void => {
      if ((child as { exitCode: number | null }).exitCode !== null || child.signalCode !== null) return
      Object.assign(child, { exitCode: code, signalCode: signal })
      stdout.end()
      stderr.end()
      setImmediate(() => child.emit('close', code, signal))
    }
    child.kill = ((sig?: NodeJS.Signals | number) => {
      call.signals.push(String(sig))
      finish(null, (typeof sig === 'string' ? sig : 'SIGTERM') as NodeJS.Signals)
      return true
    }) as ChildProcess['kill']
    stdin.on('data', (d: Buffer) => (call.stdin += d.toString()))
    stdin.on('finish', () => {
      setImmediate(() => {
        for (const line of run.stdout ?? []) stdout.write(`${line}\n`)
        if (run.stderr) stderr.write(run.stderr)
        if (!run.hang) setImmediate(() => finish(run.code ?? 0, null))
      })
    })
    return child
  }
  return { spawn, calls }
}

export function fakeCliDeps(
  spawn: SpawnFn,
  settings: Partial<AiSettings> = {},
): CliAdapterDeps & { files: Map<string, string> } {
  const files = new Map<string, string>()
  return {
    settings: () => AiSettings.parse(settings),
    runDir: (id) => `/tmp/cutroom-test/${id}`,
    findBinary: async (name) => `/usr/local/bin/${name}`,
    envFor: () => ({ PATH: '/usr/local/bin' }),
    writeFile: (p, d) => void files.set(p, d),
    spawn,
    files,
  }
}
