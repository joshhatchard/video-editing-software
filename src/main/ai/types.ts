import type { AiEvent, AiProviderId, AiProviderStatus } from '@shared/schema'
import type { AiContext, AiReply } from '@shared/ai/prompt'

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
