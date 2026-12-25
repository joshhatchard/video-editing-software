import { join } from 'node:path'
import type { AiEvent } from '@shared/schema'
import { AiReply, aiReplyJsonSchema, buildUserPrompt, parseAiReply, SYSTEM_PROMPT } from '@shared/ai/prompt'
import { detectCli, looksLikeAuthError, requireBinary, tail } from './cliCommon'
import { parseJsonLine, runCli } from './runCli'
import { strictSchema, stripNulls } from './schema'
import { AiUserError, type AiAdapter, type CliAdapterDeps } from './types'

const LABEL = 'Codex'
const SIGN_IN = 'Codex isn\'t signed in. Open a terminal, run "codex", sign in, then try again.'

/**
 * Runs the user's own, signed-in `codex` binary (flags checked against the Codex non-interactive docs
 * on 2026-12-25):
 *
 *   codex exec --json --skip-git-repo-check --sandbox read-only -C <app dir> --output-schema <file>
 *              [-m model] [resume <thread id>] -                       (prompt on stdin)
 *
 * Codex has no system prompt flag, so the rules and style guide lead the prompt.
 * `--output-schema` uses strict mode, so the schema is strictified and nulls are stripped from the reply.
 */
export function buildCodexArgs(opts: {
  cwd: string
  schemaPath: string
  model?: string
  resume?: string
}): string[] {
  const args = [
    'exec',
    '--json',
    '--skip-git-repo-check',
    '--sandbox',
    'read-only',
    '-C',
    opts.cwd,
    '--output-schema',
    opts.schemaPath,
  ]
  if (opts.model) args.push('-m', opts.model)
  if (opts.resume) args.push('resume', opts.resume)
  args.push('-')
  return args
}

export function codexPrompt(userPrompt: string): string {
  return `${SYSTEM_PROMPT}\n\nThe project and the request, as JSON:\n${userPrompt}\n\nAnswer with the JSON object only.`
}

export interface CodexOutcome {
  threadId?: string
  finalText?: string
  error?: string
}

/** Feed `codex exec --json` lines in; get status events and the last agent message out. */
export function codexStreamParser(requestId: string, onEvent: (e: AiEvent) => void) {
  const out: CodexOutcome = {}
  return {
    line(raw: string): void {
      const msg = parseJsonLine(raw)
      if (!msg) return
      const item = msg.item as { type?: string; text?: string; command?: string } | undefined
      switch (msg.type) {
        case 'thread.started':
          if (typeof msg.thread_id === 'string') out.threadId = msg.thread_id
          onEvent({ type: 'status', requestId, text: 'Codex is reading your project…' })
          return
        case 'item.started':
          if (item?.type === 'reasoning') onEvent({ type: 'status', requestId, text: 'Codex is thinking…' })
          return
        case 'item.completed':
          if (item?.type === 'agent_message' && typeof item.text === 'string') {
            out.finalText = item.text
          } else if (item?.type === 'reasoning' && typeof item.text === 'string' && item.text.trim()) {
            onEvent({ type: 'status', requestId, text: firstLine(item.text) })
          }
          return
        case 'turn.failed':
        case 'error': {
          const err = msg.error as { message?: string } | undefined
          out.error = (typeof msg.message === 'string' ? msg.message : err?.message) ?? 'unknown error'
          return
        }
      }
    },
    outcome: out,
  }
}

export function replyFromCodexText(text: string): AiReply {
  try {
    const raw: unknown = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
    return AiReply.parse(stripNulls(raw))
  } catch {
    try {
      return parseAiReply(text)
    } catch {
      throw new AiUserError('Codex answered, but not with an edit the app could read. Try again or rephrase.')
    }
  }
}

export function createCodexAdapter(deps: CliAdapterDeps): AiAdapter {
  const schema = JSON.stringify(strictSchema(aiReplyJsonSchema()), null, 2)
  return {
    id: 'codex',
    label: LABEL,
    detect: () =>
      detectCli(
        'codex',
        LABEL,
        'codex',
        deps,
        'Codex isn\'t installed. Install it, then run "codex" once in a terminal to sign in.',
      ),
    async run(ctx, opts) {
      const bin = await requireBinary('codex', LABEL, 'codex', deps)
      const cwd = deps.runDir(opts.requestId)
      const schemaPath = join(cwd, 'reply.schema.json')
      deps.writeFile(schemaPath, schema)
      const input = codexPrompt(buildUserPrompt(ctx))

      const attempt = async (resume: string | undefined) => {
        const parser = codexStreamParser(opts.requestId, opts.onEvent)
        const res = await runCli({
          command: bin,
          args: buildCodexArgs({ cwd, schemaPath, model: deps.settings().model, resume }),
          input,
          cwd,
          env: deps.envFor(bin),
          signal: opts.signal,
          timeoutMs: deps.timeoutMs,
          onLine: parser.line,
          spawn: deps.spawn,
        })
        return { res, out: parser.outcome }
      }

      opts.onEvent({ type: 'status', requestId: opts.requestId, text: 'Starting Codex…' })
      let { res, out } = await attempt(opts.sessionId)
      const failed = (): boolean => !out.finalText || res.code !== 0
      if (
        opts.sessionId &&
        failed() &&
        !res.aborted &&
        !res.timedOut &&
        !looksLikeAuthError(res.stderr + (out.error ?? ''))
      ) {
        opts.onEvent({ type: 'status', requestId: opts.requestId, text: 'Starting a new conversation…' })
        ;({ res, out } = await attempt(undefined))
      }
      if (res.aborted) throw new AiUserError('Stopped.')
      if (res.timedOut) throw new AiUserError('Codex took too long and was stopped. Try a shorter request.')
      if (!out.finalText) {
        const why = `${out.error ?? ''}\n${res.stderr}`
        if (looksLikeAuthError(why)) throw new AiUserError(SIGN_IN)
        throw new AiUserError(`Codex stopped without an answer. ${tail(out.error ?? res.stderr)}`.trim())
      }
      return { ...replyFromCodexText(out.finalText), sessionId: out.threadId ?? opts.sessionId }
    },
  }
}

const firstLine = (s: string): string => {
  const l = s
    .trim()
    .split('\n')[0]!
    .replace(/^\*+|\*+$/g, '')
  return l.length > 80 ? `${l.slice(0, 79)}…` : l
}
