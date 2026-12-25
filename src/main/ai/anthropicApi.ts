import Anthropic from '@anthropic-ai/sdk'
import type { AiSettings } from '@shared/schema'
import {
  aiReplyJsonSchema,
  buildUserPrompt,
  parseAiReply,
  SYSTEM_PROMPT,
  type AiReply,
} from '@shared/ai/prompt'
import { portableSchema } from './schema'
import { AiUserError, type AiAdapter } from './types'

const LABEL = 'Anthropic API key'
/** Default model for the API-key route. Needs the org's 30-day data retention; set another model in Settings if not. */
export const DEFAULT_API_MODEL = 'claude-opus-5-6'

export interface ApiAdapterDeps {
  settings(): AiSettings
  /** The decrypted key, read in the main process only. Never sent to the renderer. */
  apiKey(): string | undefined
  /** For tests: build a client with a fake fetch. */
  makeClient?: (apiKey: string) => Anthropic
}

/**
 * Optional route for people without Claude Code or Codex: the user's own Anthropic API key, stored with
 * Electron safeStorage. This one is billed per token, so it is never the default and never used in tests.
 * Structured output keeps the reply in the AiReply shape; server-side fallbacks retry a refused request
 * on another model (beta `server-side-fallback-2026-07-01`, `fallbacks: 'default'`).
 */
export function createAnthropicApiAdapter(deps: ApiAdapterDeps): AiAdapter {
  const schema = portableSchema(aiReplyJsonSchema()) as Record<string, unknown>
  const makeClient = deps.makeClient ?? ((apiKey: string) => new Anthropic({ apiKey }))
  return {
    id: 'anthropic-api',
    label: LABEL,
    detect: async () =>
      deps.apiKey()
        ? { id: 'anthropic-api', label: LABEL, available: true }
        : {
            id: 'anthropic-api',
            label: LABEL,
            available: false,
            detail: 'Add an API key in AI settings to use this.',
          },
    async run(ctx, opts) {
      const key = deps.apiKey()
      if (!key) throw new AiUserError('Add your Anthropic API key in AI settings first.')
      const client = makeClient(key)
      opts.onEvent({ type: 'status', requestId: opts.requestId, text: 'Asking Claude…' })
      try {
        const stream = client.beta.messages.stream(
          {
            model: deps.settings().model || DEFAULT_API_MODEL,
            max_tokens: 64000,
            system: SYSTEM_PROMPT,
            messages: [{ role: 'user', content: buildUserPrompt(ctx) }],
            output_config: { effort: 'medium', format: { type: 'json_schema', schema } },
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
          },
          { signal: opts.signal },
        )
        stream.on('text', (text) => opts.onEvent({ type: 'delta', requestId: opts.requestId, text }))
        const message = await stream.finalMessage()
        const stop = message.stop_reason as string | null
        if (stop === 'refusal') throw new AiUserError('Claude declined this request. Try rephrasing it.')
        if (stop === 'max_tokens')
          throw new AiUserError('The edit was too long to finish. Try a smaller request.')
        if (stop === 'schema_enforcement_failed') {
          throw new AiUserError("Claude's answer didn't fit the edit format. Try again.")
        }
        const text = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
        return replyFromText(text)
      } catch (err) {
        if (err instanceof AiUserError) throw err
        if (opts.signal.aborted || err instanceof Anthropic.APIUserAbortError)
          throw new AiUserError('Stopped.')
        if (err instanceof Anthropic.AuthenticationError) {
          throw new AiUserError('The API key was rejected. Check it in AI settings.')
        }
        if (err instanceof Anthropic.PermissionDeniedError) {
          throw new AiUserError('This API key cannot use that model. Pick another model in AI settings.')
        }
        if (err instanceof Anthropic.RateLimitError) {
          throw new AiUserError('The API is rate limiting this key. Wait a minute and try again.')
        }
        if (err instanceof Anthropic.APIConnectionError) {
          throw new AiUserError("Couldn't reach the Anthropic API. Check your internet connection.")
        }
        if (err instanceof Anthropic.APIError)
          throw new AiUserError(`The Anthropic API returned an error: ${err.message}`)
        throw err
      }
    },
  }
}

function replyFromText(text: string): AiReply {
  try {
    return parseAiReply(text)
  } catch {
    throw new AiUserError('Claude answered, but not with an edit the app could read. Try again or rephrase.')
  }
}
