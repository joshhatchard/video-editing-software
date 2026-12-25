import { AiSettings, Project, type AiProviderId } from '@shared/schema'
import { anthropicApiAdapter } from './anthropicApi'
import { claudeCodeAdapter } from './claudeCode'
import { codexAdapter } from './codex'
import { mockAdapter } from './mock'
import type { AiAdapter } from './types'
import { emit, handle } from '../ipc'

export const ADAPTERS: Record<AiProviderId, AiAdapter> = {
  'claude-code': claudeCodeAdapter,
  codex: codexAdapter,
  'anthropic-api': anthropicApiAdapter,
  mock: mockAdapter,
}

/** WS6 AI owns this file. TODO: persist settings in dataDir, load analysis + library for the context. */
export function registerAiIpc(): void {
  let settings = AiSettings.parse({ provider: process.env.CUTROOM_AI === 'mock' ? 'mock' : 'claude-code' })
  const running = new Map<string, AbortController>()

  handle('ai', {
    providers: async () => Promise.all(Object.values(ADAPTERS).map((a) => a.detect())),
    getSettings: async () => settings,
    setSettings: async ({ apiKey: _apiKey, ...patch }) =>
      (settings = AiSettings.parse({ ...settings, ...patch })),
    edit: async (req) => {
      const adapter = ADAPTERS[settings.provider]
      const ac = new AbortController()
      running.set(req.requestId, ac)
      const started = Date.now()
      try {
        const project = Project.parse(JSON.parse(req.projectJson))
        const reply = await adapter.run(
          {
            project,
            analysis: [],
            library: [],
            history: req.history,
            instruction: req.instruction,
            preset: req.preset,
          },
          {
            requestId: req.requestId,
            sessionId: req.sessionId,
            signal: ac.signal,
            onEvent: (e) => emit('aiEvent', e),
          },
        )
        return {
          requestId: req.requestId,
          message: reply.message,
          editList: reply.editList,
          provider: adapter.id,
          durationMs: Date.now() - started,
          sessionId: reply.sessionId,
        }
      } finally {
        running.delete(req.requestId)
      }
    },
    cancel: async (id) => running.get(id)?.abort(),
  })
}
