import { Project, type AiEditRequest, type AiProviderId } from '@shared/schema'
import type { AiContext } from '@shared/ai/prompt'
import { createAnthropicApiAdapter } from './anthropicApi'
import { createClaudeCodeAdapter } from './claudeCode'
import { createCodexAdapter } from './codex'
import { mockAdapter } from './mock'
import type { AiSettingsStore } from './settings'
import type { AiAdapter, CliAdapterDeps } from './types'

/** Folder-safe version of a renderer-supplied id. */
export const safeId = (id: string): string => id.replace(/[^\w-]/g, '_').slice(0, 80) || 'run'

export function createAdapters(store: AiSettingsStore, cli: CliAdapterDeps): Record<AiProviderId, AiAdapter> {
  return {
    'claude-code': createClaudeCodeAdapter(cli),
    codex: createCodexAdapter(cli),
    'anthropic-api': createAnthropicApiAdapter({ settings: () => store.get(), apiKey: () => store.apiKey() }),
    mock: mockAdapter,
  }
}

/** The AI context for one request. Library entries are trimmed to what the model needs. */
export function contextFromRequest(req: AiEditRequest): AiContext {
  return {
    project: Project.parse(JSON.parse(req.projectJson)),
    analysis: req.analysis ?? [],
    library: (req.library ?? []).map(({ id, name, tags, description, duration, role }) => ({
      id,
      name,
      tags,
      description,
      duration,
      role,
    })),
    history: req.history,
    instruction: req.instruction,
    preset: req.preset,
  }
}
