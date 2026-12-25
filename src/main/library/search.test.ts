import { describe, expect, it } from 'vitest'
import type { LibraryItem } from '@shared/schema'
import { normalizeTags, scoreItem, searchLibrary, tagCounts } from './search'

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

const items = [
  item({
    id: 'stare',
    name: 'blank stare',
    tags: ['awkward', 'silence'],
    description: 'guy staring blankly',
  }),
  item({ id: 'cat', name: 'shocked cat', tags: ['shock', 'reaction'], description: 'cat looks shocked' }),
  item({ id: 'boom', name: 'vine boom', kind: 'audio', role: 'sfx', tags: ['shock', 'sfx'], usageCount: 5 }),
  item({ id: 'clap', name: 'slow clap', tags: ['sarcastic', 'reaction'], spokenText: 'well done genius' }),
]

describe('normalizeTags', () => {
  it('trims, lower-cases, strips # and de-duplicates', () => {
    expect(normalizeTags([' Awkward ', '#awkward', 'Big  Mood', '', '##fail'])).toEqual([
      'awkward',
      'big mood',
      'fail',
    ])
  })
  it('handles undefined', () => expect(normalizeTags(undefined)).toEqual([]))
})

describe('scoreItem', () => {
  it('requires every query word to match somewhere', () => {
    expect(scoreItem(items[1]!, 'shocked cat')).toBeGreaterThan(0)
    expect(scoreItem(items[1]!, 'shocked dog')).toBe(0)
  })
  it('weights tag hits above description hits', () => {
    const tagged = item({ id: 'a', tags: ['awkward'] })
    const described = item({ id: 'b', description: 'awkward moment' })
    expect(scoreItem(tagged, 'awkward')).toBeGreaterThan(scoreItem(described, 'awkward'))
  })
  it('matches prefixes and spoken text', () => {
    expect(scoreItem(items[0]!, 'awk')).toBeGreaterThan(0)
    expect(scoreItem(items[3]!, 'genius')).toBeGreaterThan(0)
  })
  it('empty text matches everything', () => expect(scoreItem(items[0]!, '  ')).toBe(1))
})

describe('searchLibrary', () => {
  it('filters by role and required tags', () => {
    expect(searchLibrary(items, { role: 'sfx' }).map((i) => i.id)).toEqual(['boom'])
    expect(
      searchLibrary(items, { tags: ['Reaction'] })
        .map((i) => i.id)
        .sort(),
    ).toEqual(['cat', 'clap'])
    expect(searchLibrary(items, { tags: ['reaction', 'shock'] }).map((i) => i.id)).toEqual(['cat'])
  })
  it('ranks by score first', () => {
    // cat matches 'shock' in its tags, name and description; boom only in its tags.
    expect(searchLibrary(items, { text: 'shock' }).map((i) => i.id)).toEqual(['cat', 'boom'])
  })
  it('breaks ties by usage', () => {
    expect(searchLibrary(items, { tags: ['shock'] }).map((i) => i.id)).toEqual(['boom', 'cat'])
  })
  it('applies the limit', () => expect(searchLibrary(items, { limit: 2 })).toHaveLength(2))
  it('returns everything for an empty query, most used first', () => {
    expect(searchLibrary(items)[0]!.id).toBe('boom')
  })
})

describe('tagCounts', () => {
  it('counts tags, most used first', () => {
    const c = tagCounts(items)
    expect(c[0]).toEqual({ tag: 'reaction', count: 2 })
    expect(c.find((t) => t.tag === 'sfx')).toEqual({ tag: 'sfx', count: 1 })
  })
})
