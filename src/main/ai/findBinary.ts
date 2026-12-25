import { execFile } from 'node:child_process'
import { accessSync, constants, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'

/**
 * Apps opened from the Dock or Start menu don't get the terminal's PATH, so `claude` / `codex`
 * installed with npm, Homebrew or the native installer are often invisible to `spawn('claude')`.
 * Look in PATH, then the usual install folders, then ask the user's login shell.
 */
export interface FindDeps {
  env: NodeJS.ProcessEnv
  platform: NodeJS.Platform
  home: string
  isExecutable(path: string): boolean
  listDir(path: string): string[]
  loginShellLookup(name: string): Promise<string | undefined>
}

export async function findBinary(
  name: string,
  override: string | undefined,
  deps: FindDeps = realFindDeps(),
): Promise<string | undefined> {
  if (override) return deps.isExecutable(override) ? override : undefined
  const names = deps.platform === 'win32' ? [`${name}.exe`, `${name}.cmd`, `${name}.bat`, name] : [name]
  for (const dir of searchDirs(deps)) {
    for (const n of names) {
      const p = join(dir, n)
      if (deps.isExecutable(p)) return p
    }
  }
  if (deps.platform === 'win32') return undefined
  const fromShell = await deps.loginShellLookup(name)
  return fromShell && deps.isExecutable(fromShell) ? fromShell : undefined
}

export function searchDirs(deps: Pick<FindDeps, 'env' | 'platform' | 'home' | 'listDir'>): string[] {
  const { env, platform, home } = deps
  const fromPath = (env.PATH ?? env.Path ?? '').split(platform === 'win32' ? ';' : delimiter)
  const extra =
    platform === 'win32'
      ? [
          env.APPDATA && join(env.APPDATA, 'npm'),
          join(home, '.local', 'bin'),
          env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'claude'),
          join(home, '.bun', 'bin'),
          env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Volta', 'bin'),
        ]
      : [
          join(home, '.local', 'bin'),
          join(home, '.claude', 'local'),
          join(home, '.npm-global', 'bin'),
          join(home, '.bun', 'bin'),
          join(home, '.volta', 'bin'),
          join(home, '.yarn', 'bin'),
          '/opt/homebrew/bin',
          '/usr/local/bin',
          '/usr/bin',
          ...nvmBins(deps),
        ]
  const seen = new Set<string>()
  return [...fromPath, ...extra].filter((d): d is string => {
    if (!d || seen.has(d)) return false
    seen.add(d)
    return true
  })
}

function nvmBins(deps: Pick<FindDeps, 'home' | 'listDir'>): string[] {
  const root = join(deps.home, '.nvm', 'versions', 'node')
  return deps
    .listDir(root)
    .sort()
    .reverse()
    .map((v) => join(root, v, 'bin'))
}

/**
 * Environment for the child: the user's own env plus the binary's folder and the usual install folders
 * on PATH, because npm-installed CLIs are `#!/usr/bin/env node` scripts that need `node` on PATH.
 */
export function childEnv(
  binaryPath: string,
  deps: Pick<FindDeps, 'env' | 'platform' | 'home' | 'listDir'> = realFindDeps(),
): NodeJS.ProcessEnv {
  const sep = deps.platform === 'win32' ? ';' : delimiter
  const dirs = [dirname(binaryPath), ...searchDirs(deps)]
  const key = deps.platform === 'win32' && deps.env.Path !== undefined ? 'Path' : 'PATH'
  return { ...deps.env, [key]: [...new Set(dirs)].join(sep) }
}

export function realFindDeps(): FindDeps {
  return {
    env: process.env,
    platform: process.platform,
    home: homedir(),
    isExecutable: (p) => {
      try {
        accessSync(p, process.platform === 'win32' ? constants.F_OK : constants.X_OK)
        return true
      } catch {
        return false
      }
    },
    listDir: (p) => {
      try {
        return readdirSync(p)
      } catch {
        return []
      }
    },
    loginShellLookup: (name) =>
      new Promise((resolve) => {
        if (!/^[a-z0-9-]+$/i.test(name)) return resolve(undefined)
        const shell = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/sh')
        execFile(shell, ['-lc', `command -v ${name}`], { timeout: 4000 }, (err, out) => {
          const line = String(out ?? '')
            .trim()
            .split('\n')
            .pop()
          resolve(!err && line?.startsWith('/') ? line : undefined)
        })
      }),
  }
}
