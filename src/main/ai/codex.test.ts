import { describe, expect, it } from 'vitest'
import type { AiEvent } from '@shared/schema'
import type { AiContext } from '@shared/ai/prompt'
import { fakeProject } from '@shared/engine/testing'
import {
  buildCodexArgs,
  codexPrompt,
  codexStreamParser,
  createCodexAdapter,
  replyFromCodexText,
} from './codex'
import { fakeCliDeps, fakeSpawn } from './testFakes'

const ctx = (): AiContext => ({
  project: fakeProject(),
  analysis: [],
  library: [],
  history: [],
  instruction: 'captions please',
})
const strictReply = JSON.stringify({
  message: 'Captions on.',
  editList: {
    summary: 'captions',
    ops: [
      {
        op: 'setCaptions',
        enabled: true,
        mode: 'word',
        style: null,
        highlightColor: null,
        y: null,
        reason: 'Keeps people watching',
      },
    ],
  },
})
const lines = (text = strictReply) => [
  JSON.stringify({ type: 'thread.started', thread_id: 'th-9' }),
  JSON.stringify({ type: 'turn.started' }),
  JSON.stringify({ type: 'item.completed', item: { id: 'i1', type: 'agent_message', text } }),
  JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } }),
]
const opts = (sessionId?: string) => ({
  requestId: 'r2',
  sessionId,
  signal: new AbortController().signal,
  onEvent: (_e: AiEvent) => {},
})

describe('buildCodexArgs', () => {
  it('runs read-only in the app folder with a strict output schema and the prompt on stdin', () => {
    expect(buildCodexArgs({ cwd: '/w', schemaPath: '/w/s.json' })).toEqual([
      'exec',
      '--json',
      '--skip-git-repo-check',
      '--sandbox',
      'read-only',
      '-C',
      '/w',
      '--output-schema',
      '/w/s.json',
      '-',
    ])
    expect(
      buildCodexArgs({ cwd: '/w', schemaPath: '/w/s.json', model: 'gpt-x', resume: 'th-1' }).slice(-5),
    ).toEqual(['-m', 'gpt-x', 'resume', 'th-1', '-'])
  })

  it('leads the prompt with the rules, since Codex has no system prompt flag', () => {
    expect(codexPrompt('{"a":1}')).toMatch(/^You are the editor/)
    expect(codexPrompt('{"a":1}')).toContain('{"a":1}')
  })
})

describe('codex parsing', () => {
  it('keeps the thread id and the last agent message', () => {
    const p = codexStreamParser('r2', () => {})
    for (const l of lines()) p.line(l)
    expect(p.outcome).toEqual({ threadId: 'th-9', finalText: strictReply })
  })

  it('drops the nulls strict mode adds but keeps a null edit list', () => {
    expect(replyFromCodexText(strictReply).editList?.ops[0]).toEqual({
      op: 'setCaptions',
      enabled: true,
      mode: 'word',
      reason: 'Keeps people watching',
    })
    expect(replyFromCodexText('{"message":"just a question","editList":null}')).toEqual({
      message: 'just a question',
      editList: null,
    })
  })
})

describe('Codex adapter', () => {
  it('writes the schema, runs codex and returns the reply with the thread id', async () => {
    const { spawn, calls } = fakeSpawn(() => ({ stdout: lines() }))
    const deps = fakeCliDeps(spawn)
    const out = await createCodexAdapter(deps).run(ctx(), opts())
    expect(out).toMatchObject({ message: 'Captions on.', sessionId: 'th-9' })
    const schema = JSON.parse(deps.files.get('/tmp/cutroom-test/r2/reply.schema.json')!)
    expect(schema.additionalProperties).toBe(false)
    expect(calls[0]!.stdin).toContain('captions please')
  })

  it('falls back to a fresh run when resume fails', async () => {
    const { spawn, calls } = fakeSpawn((args) =>
      args.includes('resume')
        ? { stdout: [JSON.stringify({ type: 'error', message: 'thread not found' })], code: 1 }
        : { stdout: lines() },
    )
    const out = await createCodexAdapter(fakeCliDeps(spawn)).run(ctx(), opts('th-old'))
    expect(out.sessionId).toBe('th-9')
    expect(calls).toHaveLength(2)
  })

  it('explains a logged-out Codex', async () => {
    const { spawn } = fakeSpawn(() => ({
      stdout: [JSON.stringify({ type: 'turn.failed', error: { message: '401 Unauthorized' } })],
      code: 1,
    }))
    await expect(createCodexAdapter(fakeCliDeps(spawn)).run(ctx(), opts())).rejects.toThrow(
      /Codex isn't signed in/,
    )
  })
})
