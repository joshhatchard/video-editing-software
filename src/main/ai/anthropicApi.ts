import type { AiAdapter } from './types'
import { notImplemented } from '../notImplemented'

/** WS6 AI. Optional: @anthropic-ai/sdk with the user's own API key (kept in main via safeStorage), structured output. */
export const anthropicApiAdapter: AiAdapter = {
  id: 'anthropic-api',
  label: 'Anthropic API key',
  detect: async () => ({
    id: 'anthropic-api',
    label: 'Anthropic API key',
    available: false,
    detail: 'Add an API key in Settings',
  }),
  run: async () => notImplemented('API editing', 'WS6'),
}
