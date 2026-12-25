import type { AiEvent, AiProviderId, AiProviderStatus, AiSettings } from '@shared/schema'
import type { AiContext, AiReply } from '@shared/ai/prompt'
import type { SpawnFn } from './runCli'

/**
 * One interface for every AI backend: the user's local Claude Code CLI, Codex CLI, an Anthropic API key,
 * or the mock used in tests. Same shape as the sibling apps' AgentRunner so code can move between them.
 */
export interface AiAdapter {
  readonly id: AiProviderId
  readonly label: string
  /** Is it installed / signed in / configured? Must be fast and must not spend tokens. */
  detect(): Promise<AiProviderStatus>
  /** Run one edit request. Must honour `signal`; must return a validated AiReply (use parseAiReply). */
  run(
    ctx: AiContext,
    opts: { requestId: string; sessionId?: string; signal: AbortSignal; onEvent: (e: AiEvent) => void },
  ): Promise<AiReply & { sessionId?: string }>
}

/** What the CLI adapters need from the app. Injected so tests can run without Electron or a real CLI. */
export interface CliAdapterDeps {
  /** Current AI settings (binary path override, model). */
  settings(): AiSettings
  /** An app-owned, empty working folder for one run, so no repo hooks, MCP servers or CLAUDE.md load. */
  runDir(requestId: string): string
  findBinary(name: string, override?: string): Promise<string | undefined>
  envFor(binaryPath: string): NodeJS.ProcessEnv
  writeFile(path: string, data: string): void
  spawn?: SpawnFn
  /** Per-run time limit. Default 10 minutes. */
  timeoutMs?: number
}

/** An error whose message is written for the user (shown in the chat as is). */
export class AiUserError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'AiUserError'
  }
}
