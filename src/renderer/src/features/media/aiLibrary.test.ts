import { describe, expect, it } from 'vitest'
import { fakeProject } from '@shared/engine/testing'
import type { LibraryItem, Project } from '@shared/schema'
import { pickLibraryForPrompt, reelVocabulary, relevance } from './aiLibrary'

const item = (over: Partial<LibraryItem> & Pick<LibraryItem, 'id'>): LibraryItem => ({
  path: `/clips/${over.id}.mp4`,
  name: over.id,
  kind: 'video',
  role: 'meme',
  duration: 2,
  tags: [],
  description: '',
  addedAt: '2026-01-01T00:00:00.000Z',
  usageCount: 0,
  ...over,
})

function reel(brief: string, said: string): Project {
  const p = fakeProject()
  p.brief = brief
  p.transcripts.med_a = {
    mediaId: 'med_a',
    language: 'en',
    words: said.split(' ').map((text, i) => ({ text, start: i, end: i + 0.5 })),
  } as unknown as Project['transcripts'][string]
  return p
}

describe('reelVocabulary', () => {
  it('weights the brief and drops filler words', () => {
    const v = reelVocabulary(reel('My landlord', 'um the landlord said no pets'))
    expect(v.get('landlord')).toBe(4) // 3 from the brief + 1 spoken
    expect(v.has('um')).toBe(false)
    expect(v.has('the')).toBe(false)
    expect(v.get('pets')).toBe(1)
  })
})

describe('relevance', () => {
  const vocab = reelVocabulary(reel('', 'my cat knocked my coffee over again'))
  it('counts tag matches above description matches', () => {
    const tagged = item({ id: 'a', tags: ['cat'] })
    const described = item({ id: 'b', description: 'a cat stares' })
    expect(relevance(tagged, vocab)).toBeGreaterThan(relevance(described, vocab))
    expect(relevance(item({ id: 'c', tags: ['dog'] }), vocab)).toBe(0)
  })
})

describe('pickLibraryForPrompt', () => {
  const p = reel('When the coffee machine breaks', 'I need coffee before anyone talks to me')
  const items = [
    item({ id: 'used', tags: ['shock'], description: 'wide eyes', usageCount: 9 }),
    item({ id: 'coffee', tags: ['coffee', 'tired'], description: 'guy sips coffee slowly' }),
    item({ id: 'blank', usageCount: 50 }),
    item({ id: 'song', role: 'music', tags: ['coffee'] }),
    item({ id: 'old', tags: ['awkward'], description: 'silence', addedAt: '2025-01-01T00:00:00.000Z' }),
  ]

  it('puts matching clips first, then most used, undescribed clips last, no music', () => {
    expect(pickLibraryForPrompt(items, p).map((i) => i.id)).toEqual(['coffee', 'used', 'old', 'blank'])
  })
  it('respects the limit and sends only the fields the model needs', () => {
    const picked = pickLibraryForPrompt(items, p, 1)
    expect(picked).toEqual([
      {
        id: 'coffee',
        name: 'coffee',
        tags: ['coffee', 'tired'],
        description: 'guy sips coffee slowly',
        duration: 2,
        role: 'meme',
      },
    ])
  })
  it('works for a reel with nothing said yet', () => {
    expect(pickLibraryForPrompt(items, fakeProject()).map((i) => i.id)[0]).toBe('used')
  })
})
