import { describe, expect, it, vi } from 'vitest'
import type Anthropic from '@anthropic-ai/sdk'
import { AiReply, aiReplyJsonSchema, type AiContext } from '@shared/ai/prompt'
import { AiSettings, type AnalysisResult, type AiEvent } from '@shared/schema'
import { fakeProject } from '@shared/engine/testing'
import { applyEditList } from '@shared/engine'
import { createAnthropicApiAdapter } from './anthropicApi'
import { contextFromRequest, safeId } from './context'
import { childEnv, findBinary, type FindDeps } from './findBinary'
import { mockReply } from './mock'
import { parseJsonLine, quoteWin, runCli } from './runCli'
import { portableSchema, strictSchema, stripNulls } from './schema'
import { AiSettingsStore, type SettingsStoreDeps } from './settings'
import { fakeSpawn } from './testFakes'

const ctx = (over: Partial<AiContext> = {}): AiContext => ({
  project: fakeProject(),
  analysis: [],
  library: [],
  history: [],
  instruction: '',
  ...over,
})

describe('runCli', () => {
  it('splits stdout into lines across chunks and reports the exit code', async () => {
    const { spawn } = fakeSpawn(() => ({ stdout: ['{"a":1}', '{"b":2}'], stderr: 'warn', code: 3 }))
    const lines: string[] = []
    const res = await runCli({ command: 'x', args: [], cwd: '/', spawn, onLine: (l) => lines.push(l) })
    expect(lines).toEqual(['{"a":1}', '{"b":2}'])
    expect(res).toMatchObject({ code: 3, stderr: 'warn', aborted: false, timedOut: false })
  })

  it('times out with SIGINT first', async () => {
    const { spawn, calls } = fakeSpawn(() => ({ hang: true }))
    const res = await runCli({ command: 'x', args: [], cwd: '/', spawn, timeoutMs: 10 })
    expect(res.timedOut).toBe(true)
    expect(calls[0]!.signals).toEqual(['SIGINT'])
  })

  it('does not spawn when already cancelled', async () => {
    const { spawn, calls } = fakeSpawn(() => ({}))
    const ac = new AbortController()
    ac.abort()
    expect((await runCli({ command: 'x', args: [], cwd: '/', spawn, signal: ac.signal })).aborted).toBe(true)
    expect(calls).toHaveLength(0)
  })

  it('parses JSON lines defensively and quotes Windows args', () => {
    expect(parseJsonLine('{"x":1}')).toEqual({ x: 1 })
    expect(parseJsonLine('[1]')).toBeUndefined()
    expect(parseJsonLine('{broken')).toBeUndefined()
    expect(quoteWin('')).toBe('""')
    expect(quoteWin('plain')).toBe('plain')
    expect(quoteWin('{"a": 1}')).toBe('"{""a"": 1}"')
  })
})

describe('schemas for CLIs', () => {
  const raw = aiReplyJsonSchema()
  it('portable: shape only, closed objects, no free-form maps', () => {
    const s = JSON.stringify(portableSchema(raw))
    for (const k of [
      '"minimum"',
      '"maxLength"',
      '"default"',
      '"pattern"',
      '"oneOf"',
      '"$schema"',
      '"params"',
      '"const"',
    ]) {
      expect(s).not.toContain(k)
    }
    expect(s).toContain('"additionalProperties":false')
  })

  it('strict: every property required, optional ones nullable', () => {
    const s = strictSchema(raw) as {
      properties: { editList: { anyOf: { properties: { ops: { items: { anyOf: unknown[] } } } }[] } }
    }
    const cut = s.properties.editList.anyOf[0]!.properties.ops.items.anyOf[0] as {
      required: string[]
      properties: Record<string, unknown>
    }
    expect(cut.required).toEqual(Object.keys(cut.properties))
    expect(cut.properties.reason).toEqual({ anyOf: [{ type: 'string' }, { type: 'null' }] })
  })

  it('stripNulls makes a strict-mode reply valid for zod', () => {
    const r = stripNulls({
      message: 'm',
      editList: { summary: 's', ops: [{ op: 'deleteClip', clipId: 'c', ripple: false, reason: null }] },
    })
    expect(AiReply.parse(r).editList?.ops[0]).toEqual({ op: 'deleteClip', clipId: 'c', ripple: false })
    expect(stripNulls({ message: 'm', editList: null })).toEqual({ message: 'm', editList: null })
  })
})

describe('findBinary', () => {
  const deps = (over: Partial<FindDeps> = {}): FindDeps => ({
    env: { PATH: '/usr/bin:/bin' },
    platform: 'darwin',
    home: '/Users/j',
    isExecutable: (p) => p === '/opt/homebrew/bin/claude',
    listDir: () => [],
    loginShellLookup: async () => undefined,
    ...over,
  })

  it('finds a CLI outside the GUI PATH in the usual install folders', async () => {
    expect(await findBinary('claude', undefined, deps())).toBe('/opt/homebrew/bin/claude')
  })

  it('honours an override and the login shell', async () => {
    expect(
      await findBinary('claude', '/custom/claude', deps({ isExecutable: (p) => p === '/custom/claude' })),
    ).toBe('/custom/claude')
    expect(await findBinary('claude', '/nope', deps())).toBeUndefined()
    const viaShell = deps({
      isExecutable: (p) => p === '/weird/claude',
      loginShellLookup: async () => '/weird/claude',
    })
    expect(await findBinary('claude', undefined, viaShell)).toBe('/weird/claude')
  })

  it('looks for .cmd shims on Windows and in nvm folders on Unix', async () => {
    const win = deps({
      platform: 'win32',
      env: { Path: 'C:\\bin', APPDATA: 'C:\\Users\\j\\AppData\\Roaming' },
      isExecutable: (p) => p.includes('npm') && p.endsWith('codex.cmd'),
    })
    expect(await findBinary('codex', undefined, win)).toMatch(/npm.codex\.cmd$/)
    const nvm = deps({
      listDir: () => ['v20.1.0', 'v22.3.0'],
      isExecutable: (p) => p === '/Users/j/.nvm/versions/node/v22.3.0/bin/codex',
    })
    expect(await findBinary('codex', undefined, nvm)).toBe('/Users/j/.nvm/versions/node/v22.3.0/bin/codex')
  })

  it('puts the binary folder on the child PATH so `node` shims resolve', () => {
    const env = childEnv('/Users/j/.npm-global/bin/claude', deps())
    expect(env.PATH!.split(':')[0]).toBe('/Users/j/.npm-global/bin')
    expect(env.PATH).toContain('/opt/homebrew/bin')
  })
})

describe('AiSettingsStore', () => {
  function memDeps(
    over: Partial<SettingsStoreDeps> = {},
  ): SettingsStoreDeps & { disk: Map<string, Buffer | string> } {
    const disk = new Map<string, Buffer | string>()
    return {
      disk,
      settingsPath: '/s.json',
      keyPath: '/k.bin',
      read: (p) => {
        const v = disk.get(p)
        return v === undefined ? undefined : Buffer.from(v)
      },
      write: (p, d) => void disk.set(p, d),
      remove: (p) => void disk.delete(p),
      secure: () => true,
      encrypt: (s) => Buffer.from(`enc:${s}`),
      decrypt: (b) => b.toString().replace(/^enc:/, ''),
      forceMock: false,
      ...over,
    }
  }

  it('persists settings and keeps the key encrypted and out of the settings', () => {
    const d = memDeps()
    const store = new AiSettingsStore(d)
    expect(store.get()).toEqual(AiSettings.parse({}))
    const next = store.update({ provider: 'anthropic-api', model: ' ', apiKey: 'sk-ant-api03-abcdefghijkl' })
    expect(next).toMatchObject({ provider: 'anthropic-api', hasApiKey: true })
    expect(next.model).toBeUndefined()
    expect(String(d.disk.get('/k.bin'))).toBe('enc:sk-ant-api03-abcdefghijkl')
    expect(String(d.disk.get('/s.json'))).not.toContain('sk-ant')
    expect(new AiSettingsStore(d).apiKey()).toBe('sk-ant-api03-abcdefghijkl')
    store.update({ apiKey: '' })
    expect(store.get().hasApiKey).toBe(false)
  })

  it('refuses keys it cannot store safely or that look wrong', () => {
    expect(() =>
      new AiSettingsStore(memDeps({ secure: () => false })).update({ apiKey: 'sk-ant-api03-abcdefghijkl' }),
    ).toThrow(/secure keychain/)
    expect(() => new AiSettingsStore(memDeps()).update({ apiKey: 'hello' })).toThrow(/sk-ant-/)
  })

  it('forces the mock in tests without overwriting the saved choice', () => {
    const d = memDeps({ forceMock: true })
    d.disk.set('/s.json', JSON.stringify({ provider: 'codex' }))
    const store = new AiSettingsStore(d)
    expect(store.get().provider).toBe('mock')
    store.update({ model: 'x' })
    expect(String(d.disk.get('/s.json'))).toBe(JSON.stringify({ provider: 'codex' }))
  })
})

describe('mock adapter', () => {
  const analysis: AnalysisResult = {
    mediaId: 'med_a',
    silences: [],
    retakes: [],
    createdAt: '',
    suggestions: [
      { id: 's1', mediaId: 'med_a', sourceStart: 2, sourceEnd: 3, reason: 'silence', confidence: 0.9 },
      {
        id: 's2',
        mediaId: 'med_a',
        sourceStart: 2.5,
        sourceEnd: 4,
        reason: 'filler',
        confidence: 0.9,
        note: '"um"',
      },
      { id: 's3', mediaId: 'med_a', sourceStart: 10, sourceEnd: 11, reason: 'stutter', confidence: 0.9 },
    ],
  }
  const library = [
    {
      id: 'lib_cat',
      name: 'Shocked cat',
      tags: ['shock'],
      description: 'cat stares',
      duration: 2,
      role: 'meme' as const,
    },
  ]

  it('auto: merged cuts, captions, headline over the cut length and a meme cutaway', () => {
    const p = fakeProject()
    p.brief = 'When the client says "quick change"'
    p.transcripts.med_a = {
      mediaId: 'med_a',
      language: 'en',
      model: 't',
      words: [],
      segments: [],
      createdAt: '',
    }
    const r = mockReply(ctx({ project: p, analysis: [analysis], library, preset: 'auto' }))
    const ops = r.editList!.ops
    expect(ops.filter((o) => o.op === 'cutSource')).toHaveLength(2)
    expect(ops.find((o) => o.op === 'setCaptions')).toMatchObject({ enabled: true, mode: 'word' })
    expect(ops.find((o) => o.op === 'addText')).toMatchObject({ role: 'headline', duration: 27 })
    expect(ops.find((o) => o.op === 'insertMedia')).toMatchObject({
      libraryItemId: 'lib_cat',
      placement: 'overlay',
    })
    expect(ops.every((o) => o.reason)).toBe(true)
    expect(r.editList!.summary).toBe('2 cuts, captions, headline, 1 meme')
    // The cuts and text apply cleanly through the real engine.
    const result = applyEditList(p, {
      summary: '',
      ops: ops.filter((o) => o.op === 'cutSource' || o.op === 'addText'),
    })
    expect(result.results.every((x) => x.ok)).toBe(true)
  })

  it('follows a single preset and answers questions with no edits', () => {
    const r = mockReply(ctx({ analysis: [analysis], preset: 'tighten' }))
    expect(new Set(r.editList!.ops.map((o) => o.op))).toEqual(new Set(['cutSource']))
    expect(mockReply(ctx({ instruction: 'what can you do?' })).editList).toBeNull()
    expect(mockReply(ctx({ preset: 'captions' })).editList).toBeNull()
  })
})

describe('request context', () => {
  it('rebuilds the context from the IPC request and trims library items', () => {
    const c = contextFromRequest({
      requestId: 'r',
      instruction: 'go',
      preset: 'auto',
      projectJson: JSON.stringify(fakeProject()),
      history: [],
      library: [
        {
          id: 'l',
          name: 'n',
          tags: [],
          description: 'd',
          duration: 1,
          role: 'meme',
          path: '/secret/path.mp4',
        } as never,
      ],
    })
    expect(c.library).toEqual([{ id: 'l', name: 'n', tags: [], description: 'd', duration: 1, role: 'meme' }])
    expect(c.analysis).toEqual([])
    expect(safeId('../../etc')).toBe('______etc')
  })
})

describe('Anthropic API adapter', () => {
  const settings = () => AiSettings.parse({ provider: 'anthropic-api' })
  const events: AiEvent[] = []
  const opts = {
    requestId: 'r',
    signal: new AbortController().signal,
    onEvent: (e: AiEvent) => events.push(e),
  }

  it('is unavailable without a key and never builds a client', async () => {
    const makeClient = vi.fn()
    const a = createAnthropicApiAdapter({ settings, apiKey: () => undefined, makeClient })
    expect((await a.detect()).available).toBe(false)
    await expect(a.run(ctx(), opts)).rejects.toThrow(/API key/)
    expect(makeClient).not.toHaveBeenCalled()
  })

  it('streams text and parses the structured reply', async () => {
    let params: Record<string, unknown> = {}
    const fakeClient = {
      beta: {
        messages: {
          stream: (p: Record<string, unknown>) => {
            params = p
            const handlers: Record<string, (t: string) => void> = {}
            return {
              on: (ev: string, fn: (t: string) => void) => void (handlers[ev] = fn),
              finalMessage: async () => {
                handlers.text?.('{"message":')
                return {
                  stop_reason: 'end_turn',
                  content: [{ type: 'text', text: '{"message":"ok","editList":null}' }],
                }
              },
            }
          },
        },
      },
    } as unknown as Anthropic
    const a = createAnthropicApiAdapter({ settings, apiKey: () => 'sk-ant-x', makeClient: () => fakeClient })
    expect(await a.run(ctx(), opts)).toEqual({ message: 'ok', editList: null })
    expect(params).toMatchObject({ model: 'claude-opus-5-6', fallbacks: 'default' })
    expect((params.output_config as { format: { type: string } }).format.type).toBe('json_schema')
    expect(events.some((e) => e.type === 'delta')).toBe(true)
  })
})
