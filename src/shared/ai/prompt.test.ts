import { describe, expect, it } from 'vitest'
import { aiReplyJsonSchema, buildUserPrompt, parseAiReply } from './prompt'
import { fakeProject } from '../engine/testing'

describe('ai prompt', () => {
  it('builds a prompt that includes clip ids and word timings', () => {
    const p = fakeProject()
    p.transcripts['med_a'] = {
      mediaId: 'med_a',
      language: 'en',
      model: 'test',
      createdAt: '',
      segments: [],
      words: [{ text: 'hi', start: 0.5, end: 0.7 }],
    }
    const out = JSON.parse(
      buildUserPrompt({
        project: p,
        analysis: [],
        library: [],
        history: [],
        instruction: 'tighten',
        preset: 'tighten',
      }),
    )
    expect(out.tracks[0].clips[0].id).toBe('clip_main')
    expect(out.transcripts[0].words[0]).toEqual(['hi', 0.5, 0.7])
  })

  it('parses fenced JSON and validates ops', () => {
    const reply = parseAiReply(
      'Sure!\n```json\n{"message":"done","editList":{"summary":"s","ops":[{"op":"splitClip","clipId":"c","at":1}]}}\n```',
    )
    expect(reply.editList?.ops[0]).toMatchObject({ op: 'splitClip' })
    expect(() =>
      parseAiReply('{"message":"x","editList":{"summary":"s","ops":[{"op":"explode"}]}}'),
    ).toThrow()
  })

  it('exports a JSON schema for structured output', () => {
    expect(aiReplyJsonSchema()).toHaveProperty('properties.editList')
  })
})

describe('system prompt', () => {
  it('carries the style guide and the op recipes the model needs', async () => {
    const { SYSTEM_PROMPT, STYLE_GUIDE } = await import('./prompt')
    expect(SYSTEM_PROMPT).toContain(STYLE_GUIDE)
    expect(SYSTEM_PROMPT).toContain('"op":"insertMedia","libraryItemId"')
    expect(SYSTEM_PROMPT).toContain('"op":"setCaptions","enabled":true,"mode":"word"')
    expect(STYLE_GUIDE).toMatch(/first 1–2 seconds/)
  })
})
