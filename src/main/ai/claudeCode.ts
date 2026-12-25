import type { AiAdapter } from './types'
import { notImplemented } from '../notImplemented'

/**
 * WS6 AI. Spawn the user's own logged-in `claude` binary headlessly:
 *   claude -p --output-format stream-json --verbose --json-schema <aiReplyJsonSchema> --append-system-prompt <SYSTEM_PROMPT>
 * in an app-owned empty cwd (dataDir('ai-runs', requestId)) so no repo hooks/MCP servers run, with tools disabled.
 * Never read ~/.claude credentials. Stream text deltas as AiEvents; parse the final `result`/`structured_output`.
 */
export const claudeCodeAdapter: AiAdapter = {
  id: 'claude-code',
  label: 'Claude Code',
  detect: async () => ({
    id: 'claude-code',
    label: 'Claude Code',
    available: false,
    detail: 'Detection not built yet (WS6)',
  }),
  run: async () => notImplemented('Claude Code editing', 'WS6'),
}
