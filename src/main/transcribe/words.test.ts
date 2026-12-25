import { describe, expect, it } from 'vitest'
import { buildSegments, toWords } from './words'

describe('toWords', () => {
  it('trims, offsets into source time and rounds', () => {
    const w = toWords(
      [
        { text: ' So', timestamp: [0.0, 0.32] },
        { text: ' today', timestamp: [0.32, 0.7] },
      ],
      30,
      28,
    )
    expect(w).toEqual([
      { text: 'So', start: 30, end: 30.32 },
      { text: 'today', start: 30.32, end: 30.7 },
    ])
  })
  it('glues punctuation-only pieces onto the previous word and drops empties', () => {
    const w = toWords(
      [
        { text: ' fast', timestamp: [1, 1.4] },
        { text: '.', timestamp: [1.4, 1.4] },
        { text: '  ', timestamp: [1.4, 1.5] },
      ],
      0,
      5,
    )
    expect(w).toEqual([{ text: 'fast.', start: 1, end: 1.4 }])
  })
  it('keeps fillers Whisper does write', () => {
    const w = toWords([{ text: ' Um,', timestamp: [0, 0.3] }], 0, 2)
    expect(w[0]!.text).toBe('Um,')
  })
  it('fills a missing end from the next word or the chunk end', () => {
    const w = toWords(
      [
        { text: ' a', timestamp: [0, null] },
        { text: ' b', timestamp: [0.5, null] },
      ],
      10,
      2,
    )
    expect(w).toEqual([
      { text: 'a', start: 10, end: 10.5 },
      { text: 'b', start: 10.5, end: 12 },
    ])
  })
  it('keeps words inside the chunk and in order', () => {
    const w = toWords(
      [
        { text: ' x', timestamp: [-0.2, 0.5] },
        { text: ' y', timestamp: [0.3, 9] },
      ],
      0,
      2,
    )
    expect(w).toEqual([
      { text: 'x', start: 0, end: 0.5 },
      { text: 'y', start: 0.5, end: 2 },
    ])
  })
})

describe('buildSegments', () => {
  const W = (text: string, start: number, end: number) => ({ text, start, end })
  it('splits at sentence ends and long pauses', () => {
    const words = [
      W('Hi', 0, 0.2),
      W('there.', 0.2, 0.5),
      W('So', 0.6, 0.8),
      W('yeah', 0.8, 1),
      W('ok', 2.5, 2.7),
    ]
    expect(buildSegments(words)).toEqual([
      { start: 0, end: 0.5, text: 'Hi there.', wordStart: 0, wordEnd: 2 },
      { start: 0.6, end: 1, text: 'So yeah', wordStart: 2, wordEnd: 4 },
      { start: 2.5, end: 2.7, text: 'ok', wordStart: 4, wordEnd: 5 },
    ])
  })
  it('caps very long runs', () => {
    const words = Array.from({ length: 7 }, (_, i) => W(`w${i}`, i * 0.1, i * 0.1 + 0.05))
    expect(buildSegments(words, { maxWords: 3 }).map((s) => s.wordEnd)).toEqual([3, 6, 7])
  })
  it('handles quotes after a full stop and an empty list', () => {
    expect(buildSegments([W('"Go."', 0, 1), W('Now', 1, 2)])).toHaveLength(2)
    expect(buildSegments([])).toEqual([])
  })
})
