import type { AiEvent } from '@shared/schema'
import { AiReply, aiReplyJsonSchema, buildUserPrompt, parseAiReply, SYSTEM_PROMPT } from '@shared/ai/prompt'
import { detectCli, looksLikeAuthError, looksLikeUnknownFlag, requireBinary, tail } from './cliCommon'
import { parseJsonLine, runCli } from './runCli'
import { portableSchema } from './schema'
import { AiUserError, type AiAdapter, type CliAdapterDeps } from './types'

const LABEL = 'Claude Code'
const SIGN_IN = 'Claude Code isn\'t signed in. Open a terminal, run "claude", sign in, then try again.'

/**
 * Runs the user's own, signed-in `claude` binary headlessly (flags checked against
 * code.claude.com/docs/en/cli-reference on 2026-12-25):
 *
 *   claude -p --output-format stream-json --verbose --json-schema <schema> --append-system-prompt <rules>
 *          --include-partial-messages --tools "" --strict-mcp-config --disable-slash-commands
 *          [--model m] [--resume id]                                   (prompt on stdin)
 *
 * - Runs in an app-owned empty folder, so no project hooks, `.mcp.json` or CLAUDE.md load.
 * - `--tools ""` gives the model no tools: it only reads the prompt and answers with JSON.
 * - No `--bare`: bare mode ignores the claude.ai login and needs an API key.
 * - We never read ~/.claude credentials; a missing login surfaces as an error from the run.
 */
export function buildClaudeArgs(opts: {
  schema: string
  model?: string
  resume?: string
  minimal?: boolean
}): string[] {
  const args = [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--json-schema',
    opts.schema,
    '--append-system-prompt',
    SYSTEM_PROMPT,
  ]
  if (!opts.minimal) {
    args.push('--include-partial-messages', '--tools', '', '--strict-mcp-config', '--disable-slash-commands')
  }
  if (opts.model) args.push('--model', opts.model)
  if (opts.resume) args.push('--resume', opts.resume)
  return args
}

export interface ClaudeResult {
  isError: boolean
  text: string
  structured?: unknown
  sessionId?: string
}

/** Feed stream-json lines in; get AiEvents out and the final `result` message at the end. */
export function claudeStreamParser(requestId: string, onEvent: (e: AiEvent) => void) {
  let result: ClaudeResult | undefined
  let sessionId: string | undefined
  return {
    line(raw: string): void {
      const msg = parseJsonLine(raw)
      if (!msg) return
      if (typeof msg.session_id === 'string') sessionId = msg.session_id
      if (msg.type === 'system' && msg.subtype === 'init') {
        onEvent({ type: 'status', requestId, text: 'Claude is reading your project…' })
      } else if (msg.type === 'system' && msg.subtype === 'api_retry') {
        onEvent({ type: 'status', requestId, text: 'Claude is busy, retrying…' })
      } else if (msg.type === 'stream_event') {
        const ev = msg.event as { delta?: { type?: string; text?: string } } | undefined
        if (ev?.delta?.type === 'text_delta' && ev.delta.text) {
          onEvent({ type: 'delta', requestId, text: ev.delta.text })
        }
      } else if (msg.type === 'result') {
        result = {
          isError: msg.is_error === true || (typeof msg.subtype === 'string' && msg.subtype !== 'success'),
          text: typeof msg.result === 'string' ? msg.result : '',
          structured: msg.structured_output,
          sessionId: typeof msg.session_id === 'string' ? msg.session_id : sessionId,
        }
      }
    },
    get result(): ClaudeResult | undefined {
      return result
    },
    get sessionId(): string | undefined {
      return sessionId
    },
  }
}

/** Turn the final result into a validated reply, or a message the user can act on. */
export function replyFromClaudeResult(r: ClaudeResult): AiReply {
  if (r.isError) {
    if (looksLikeAuthError(r.text)) throw new AiUserError(SIGN_IN)
    throw new AiUserError(`Claude Code stopped with an error: ${tail(r.text) || 'no details'}`)
  }
  if (r.structured !== undefined && r.structured !== null) {
    const parsed = AiReply.safeParse(r.structured)
    if (parsed.success) return parsed.data
  }
  try {
    return parseAiReply(r.text)
  } catch {
    throw new AiUserError('Claude answered, but not with an edit the app could read. Try again or rephrase.')
  }
}

export function createClaudeCodeAdapter(deps: CliAdapterDeps): AiAdapter {
  const schema = JSON.stringify(portableSchema(aiReplyJsonSchema()))
  return {
    id: 'claude-code',
    label: LABEL,
    detect: () =>
      detectCli(
        'claude-code',
        LABEL,
        'claude',
        deps,
        'Claude Code isn\'t installed. Install it, then run "claude" once in a terminal to sign in.',
      ),
    async run(ctx, opts) {
      const bin = await requireBinary('claude', LABEL, 'claude-code', deps)
      const settings = deps.settings()
      const prompt = buildUserPrompt(ctx)
      const cwd = deps.runDir(opts.requestId)

      const attempt = async (resume: string | undefined, minimal: boolean) => {
        const parser = claudeStreamParser(opts.requestId, opts.onEvent)
        const res = await runCli({
          command: bin,
          args: buildClaudeArgs({ schema, model: settings.model, resume, minimal }),
          input: prompt,
          cwd,
          env: deps.envFor(bin),
          signal: opts.signal,
          timeoutMs: deps.timeoutMs,
          onLine: parser.line,
          spawn: deps.spawn,
        })
        return { res, parser }
      }

      opts.onEvent({ type: 'status', requestId: opts.requestId, text: 'Starting Claude Code…' })
      let minimal = false
      let { res, parser } = await attempt(opts.sessionId, minimal)
      if (!parser.result && !res.aborted && looksLikeUnknownFlag(res.stderr)) {
        // An older Claude Code: drop the newer flags and go again.
        minimal = true
        ;({ res, parser } = await attempt(opts.sessionId, minimal))
      }
      const authProblem = looksLikeAuthError(res.stderr + (parser.result?.text ?? ''))
      if (
        opts.sessionId &&
        !res.aborted &&
        !res.timedOut &&
        !authProblem &&
        (!parser.result || parser.result.isError)
      ) {
        // The saved conversation may be gone. The prompt carries the whole project, so start fresh.
        opts.onEvent({ type: 'status', requestId: opts.requestId, text: 'Starting a new conversation…' })
        ;({ res, parser } = await attempt(undefined, minimal))
      }
      if (res.aborted) throw new AiUserError('Stopped.')
      if (res.timedOut)
        throw new AiUserError('Claude Code took too long and was stopped. Try a shorter request.')
      if (!parser.result) {
        if (looksLikeAuthError(res.stderr + res.stdout)) throw new AiUserError(SIGN_IN)
        throw new AiUserError(
          `Claude Code exited without an answer (code ${res.code ?? res.signal}). ${tail(res.stderr)}`.trim(),
        )
      }
      const reply = replyFromClaudeResult(parser.result)
      return { ...reply, sessionId: parser.result.sessionId ?? parser.sessionId }
    },
  }
}
