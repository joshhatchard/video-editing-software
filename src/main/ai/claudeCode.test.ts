import { describe, expect, it } from 'vitest'
import type { AiEvent } from '@shared/schema'
import type { AiContext } from '@shared/ai/prompt'
import { fakeProject } from '@shared/engine/testing'
import {
  buildClaudeArgs,
  claudeStreamParser,
  createClaudeCodeAdapter,
  replyFromClaudeResult,
} from './claudeCode'
import { fakeCliDeps, fakeSpawn } from './testFakes'

const ctx = (): AiContext => ({
  project: fakeProject(),
  analysis: [],
  library: [],
  history: [],
  instruction: 'tighten it',
})
const reply = {
  message: 'Cut 1 pause.',
  editList: {
    summary: '1 cut',
    ops: [{ op: 'cutSource', mediaId: 'med_a', sourceStart: 1, sourceEnd: 2, reason: 'pause' }],
  },
}
const result = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'result',
    subtype: 'success',
    is_error: false,
    result: '',
    structured_output: reply,
    session_id: 'sess-1',
    ...over,
  })
const run = (opts: { sessionId?: string; signal?: AbortSignal } = {}) => {
  const events: AiEvent[] = []
  return {
    events,
    opts: {
      requestId: 'r1',
      sessionId: opts.sessionId,
      signal: opts.signal ?? new AbortController().signal,
      onEvent: (e: AiEvent) => events.push(e),
    },
  }
}

describe('buildClaudeArgs', () => {
  it('runs headless with structured output, no tools and no project config', () => {
    const args = buildClaudeArgs({ schema: '{}', model: 'opus', resume: 'abc' })
    expect(args.slice(0, 4)).toEqual(['-p', '--output-format', 'stream-json', '--verbose'])
    expect(args).toContain('--json-schema')
    expect(args[args.indexOf('--tools') + 1]).toBe('')
    expect(args).toContain('--strict-mcp-config')
    expect(args).toContain('--include-partial-messages')
    expect(args).not.toContain('--bare') // bare mode ignores the user's subscription login
    expect(args.slice(-4)).toEqual(['--model', 'opus', '--resume', 'abc'])
  })

  it('has a minimal form for older CLIs', () => {
    const args = buildClaudeArgs({ schema: '{}', minimal: true })
    expect(args).not.toContain('--tools')
    expect(args).toContain('--json-schema')
  })
})

describe('claudeStreamParser', () => {
  it('turns text deltas into events and keeps the final result', () => {
    const events: AiEvent[] = []
    const p = claudeStreamParser('r1', (e) => events.push(e))
    p.line(JSON.stringify({ type: 'system', subtype: 'init', session_id: 's' }))
    p.line(
      JSON.stringify({
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hel' } },
      }),
    )
    p.line('not json warning')
    p.line(result())
    expect(events).toEqual([
      { type: 'status', requestId: 'r1', text: 'Claude is reading your project…' },
      { type: 'delta', requestId: 'r1', text: 'Hel' },
    ])
    expect(p.result).toMatchObject({ isError: false, sessionId: 'sess-1' })
  })
})

describe('replyFromClaudeResult', () => {
  it('prefers structured_output and falls back to the text', () => {
    expect(replyFromClaudeResult({ isError: false, text: '', structured: reply }).editList?.ops).toHaveLength(
      1,
    )
    expect(
      replyFromClaudeResult({
        isError: false,
        text: 'Here:\n```json\n{"message":"hi","editList":null}\n```',
      }),
    ).toEqual({
      message: 'hi',
      editList: null,
    })
  })

  it('explains sign-in problems in plain words', () => {
    expect(() =>
      replyFromClaudeResult({ isError: true, text: 'Invalid API key · Please run /login' }),
    ).toThrow(/isn't signed in/)
    expect(() => replyFromClaudeResult({ isError: false, text: 'no json here' })).toThrow(/not with an edit/)
  })
})

describe('Claude Code adapter', () => {
  it('sends the prompt on stdin and returns the validated reply with the session id', async () => {
    const { spawn, calls } = fakeSpawn(() => ({
      stdout: [JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sess-1' }), result()],
    }))
    const adapter = createClaudeCodeAdapter(fakeCliDeps(spawn, { provider: 'claude-code', model: 'sonnet' }))
    const r = run()
    const out = await adapter.run(ctx(), r.opts)
    expect(out.editList?.ops[0]).toMatchObject({ op: 'cutSource', reason: 'pause' })
    expect(out.sessionId).toBe('sess-1')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.command).toBe('/usr/local/bin/claude')
    expect(calls[0]!.cwd).toBe('/tmp/cutroom-test/r1')
    expect(JSON.parse(calls[0]!.stdin).instruction).toBe('tighten it')
    expect(calls[0]!.args).toContain('sonnet')
  })

  it('starts a fresh conversation when the saved one cannot be resumed', async () => {
    const { spawn, calls } = fakeSpawn((args) =>
      args.includes('--resume')
        ? { stderr: 'No conversation found with session ID: old', code: 1 }
        : { stdout: [result()] },
    )
    const adapter = createClaudeCodeAdapter(fakeCliDeps(spawn))
    const out = await adapter.run(ctx(), run({ sessionId: 'old' }).opts)
    expect(out.message).toBe('Cut 1 pause.')
    expect(calls.map((c) => c.args.includes('--resume'))).toEqual([true, false])
  })

  it('retries with fewer flags on an older Claude Code', async () => {
    const { spawn, calls } = fakeSpawn((args) =>
      args.includes('--tools')
        ? { stderr: "error: unknown option '--tools'", code: 1 }
        : { stdout: [result()] },
    )
    const out = await createClaudeCodeAdapter(fakeCliDeps(spawn)).run(ctx(), run().opts)
    expect(out.message).toBe('Cut 1 pause.')
    expect(calls).toHaveLength(2)
  })

  it('tells the user to sign in when the CLI is logged out', async () => {
    const { spawn } = fakeSpawn(() => ({
      stdout: [
        result({ is_error: true, result: 'Not logged in · Please run /login', structured_output: undefined }),
      ],
    }))
    await expect(createClaudeCodeAdapter(fakeCliDeps(spawn)).run(ctx(), run().opts)).rejects.toThrow(
      'Claude Code isn\'t signed in. Open a terminal, run "claude", sign in, then try again.',
    )
  })

  it('stops the CLI with SIGINT when cancelled', async () => {
    const { spawn, calls } = fakeSpawn(() => ({ hang: true }))
    const ac = new AbortController()
    const pending = createClaudeCodeAdapter(fakeCliDeps(spawn)).run(ctx(), run({ signal: ac.signal }).opts)
    await new Promise((r) => setTimeout(r, 20))
    ac.abort()
    await expect(pending).rejects.toThrow('Stopped.')
    expect(calls[0]!.signals[0]).toBe('SIGINT')
  })

  it('reports a missing install without spawning', async () => {
    const { spawn, calls } = fakeSpawn(() => ({}))
    const deps = { ...fakeCliDeps(spawn), findBinary: async () => undefined }
    const adapter = createClaudeCodeAdapter(deps)
    expect(await adapter.detect()).toMatchObject({
      available: false,
      detail: expect.stringMatching(/isn't installed/),
    })
    await expect(adapter.run(ctx(), run().opts)).rejects.toThrow(/isn't installed/)
    expect(calls).toHaveLength(0)
  })

  it('detects an installed CLI and its version without a model call', async () => {
    const { spawn, calls } = fakeSpawn(() => ({ stdout: ['2.1.358 (Claude Code)'] }))
    expect(await createClaudeCodeAdapter(fakeCliDeps(spawn)).detect()).toEqual({
      id: 'claude-code',
      label: 'Claude Code',
      available: true,
      version: '2.1.358',
    })
    expect(calls[0]!.args).toEqual(['--version'])
  })
})
