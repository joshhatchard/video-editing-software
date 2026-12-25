import { describe, expect, it } from 'vitest'
import { analyze } from './analyze'
import { fitWordsToAudio } from './fit'

describe('fitWordsToAudio', () => {
  it('pulls a word that runs on through a pause back to where the audio stops, with a small margin', () => {
    const words = [
      { text: 'hello', start: 0, end: 1.5 }, // really 0–0.5, then a 1 s pause
      { text: 'there', start: 1.5, end: 2 },
    ]
    const fitted = fitWordsToAudio(words, [{ start: 0.5, end: 1.5 }])
    expect(fitted[0]).toEqual({ text: 'hello', start: 0, end: 0.62 })
    expect(fitted[1]).toEqual(words[1])
  })

  it('keeps the longest piece when a word swallowed an un-transcribed sound', () => {
    const fitted = fitWordsToAudio(
      [{ text: 'comfy.', start: 1, end: 2.5 }], // comfy 1–1.5, pause, "um" 1.8–2.0, pause
      [
        { start: 1.5, end: 1.8 },
        { start: 2.0, end: 2.5 },
      ],
    )
    expect(fitted[0]).toMatchObject({ start: 1, end: 1.62 })
  })

  it('leaves quiet words that sit wholly inside a silence, and words with no silence, alone', () => {
    const words = [
      { text: 'shh', start: 1, end: 1.3 },
      { text: 'loud', start: 2, end: 2.3 },
    ]
    expect(fitWordsToAudio(words, [{ start: 0.9, end: 1.4 }])).toEqual(words)
  })
})

describe('analyze with touching word timings', () => {
  it('still cuts the pause between words whose timings touch', () => {
    const res = analyze({
      mediaId: 'med_a',
      duration: 3,
      transcript: {
        mediaId: 'med_a',
        language: 'en',
        model: 'test',
        words: [
          { text: 'hello', start: 0, end: 1.5 },
          { text: 'there.', start: 1.5, end: 2 },
        ],
        segments: [],
        createdAt: 'x',
      },
      silences: [
        { start: 0.5, end: 1.5 },
        { start: 2.0, end: 3 },
      ],
      now: () => 'x',
    })
    const pause = res.suggestions.find((c) => c.reason === 'silence')
    expect(pause).toBeDefined()
    expect(pause!.sourceStart).toBeGreaterThanOrEqual(0.62)
    expect(pause!.sourceEnd).toBeCloseTo(1.44, 2)
  })
})
