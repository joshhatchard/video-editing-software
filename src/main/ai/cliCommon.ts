import type { AiProviderId, AiProviderStatus } from '@shared/schema'
import { runCli } from './runCli'
import { AiUserError, type CliAdapterDeps } from './types'

/**
 * Installed = the binary exists and `--version` exits 0. We never read the CLI's credential files;
 * a missing login shows up as a friendly error on the first run instead.
 */
export async function detectCli(
  id: AiProviderId,
  label: string,
  binaryName: string,
  deps: CliAdapterDeps,
  notInstalled: string,
): Promise<AiProviderStatus> {
  const override = deps.settings().binaryPath
  const bin = await deps.findBinary(
    binaryName,
    override && deps.settings().provider === id ? override : undefined,
  )
  if (!bin) return { id, label, available: false, detail: notInstalled }
  try {
    const res = await runCli({
      command: bin,
      args: ['--version'],
      cwd: deps.runDir('detect'),
      env: deps.envFor(bin),
      timeoutMs: 8000,
      spawn: deps.spawn,
    })
    if (res.code !== 0) {
      return {
        id,
        label,
        available: false,
        detail: `${label} is installed but didn't start. Try running "${binaryName} --version" in a terminal.`,
      }
    }
    const version = res.stdout.match(/\d+\.\d+\.\d+[\w.-]*/)?.[0]
    return { id, label, available: true, version }
  } catch {
    return { id, label, available: false, detail: notInstalled }
  }
}

export async function requireBinary(
  binaryName: string,
  label: string,
  ownId: AiProviderId,
  deps: CliAdapterDeps,
): Promise<string> {
  const s = deps.settings()
  const bin = await deps.findBinary(binaryName, s.provider === ownId ? s.binaryPath : undefined)
  if (!bin) {
    throw new AiUserError(
      `${label} isn't installed on this computer. Install it, sign in once in a terminal, then try again.`,
    )
  }
  return bin
}

/** Messages that mean "not signed in", across both CLIs. */
export const looksLikeAuthError = (text: string): boolean =>
  /not (logged|signed) in|log ?in required|please (log|sign) ?in|unauthori[sz]ed|\b401\b|authentication|invalid api key|credentials/i.test(
    text,
  )

/** Older CLI versions reject flags they don't know. */
export const looksLikeUnknownFlag = (text: string): boolean =>
  /unknown (option|argument|flag)|unexpected argument|unrecognized (option|argument)/i.test(text)

export const tail = (s: string, n = 400): string => {
  const t = s.trim()
  return t.length > n ? `…${t.slice(-n)}` : t
}
