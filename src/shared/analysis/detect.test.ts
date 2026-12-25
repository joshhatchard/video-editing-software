import { describe, expect, it } from 'vitest'
import { AnalysisSettings, type CutSuggestion } from '../schema'
import {
  deadAirCuts,
  findFillers,
  findRetakes,
  findRetakeSpans,
  findStutters,
  findVoicedGaps,
  mergeSuggestions,
  retakesToCuts,
  silencesToCuts,
  wordGapSilences,
} from './detect'
import { clipsKeptWords, keptText, speak } from './testing'

const S = AnalysisSettings.parse({})
let n = 0
const makeId = (): string => `sug_${++n}`

describe('findFillers', () => {
  it('cuts hesitation sounds and keeps the words around them', () => {
    const t = speak('so um today we are uhhh testing.')
    const cuts = findFillers(t, S, { makeId })
    expect(cuts).toHaveLength(2)
    expect(cuts.every((c) => c.reason === 'filler')).toBe(true)
    expect(keptText(t, cuts)).toBe('so today we are testing.')
    expect(clipsKeptWords(t, cuts)).toBe(false)
    expect(cuts[0]!.note).toBe('filler "um"')
  })

  it('joins back-to-back fillers into one cut', () => {
    const t = speak('right, um, uh, let us start.')
    const cuts = findFillers(t, S)
    expect(cuts).toHaveLength(1)
    expect(cuts[0]!.note).toBe('fillers "um uh"')
    expect(keptText(t, cuts)).toBe('right, let us start.')
  })

  it('leaves padding before the next word and closes the gap behind it', () => {
    const t = speak('hello [0.5] um [0.5] world')
    const [cut] = findFillers(t, S)
    const [hello, um, world] = t.words
    expect(cut!.sourceStart).toBeCloseTo(hello!.end + S.padding, 3)
    expect(cut!.sourceEnd).toBeCloseTo(world!.start - S.padding, 3)
    expect(cut!.sourceStart).toBeLessThan(um!.start)
  })

  it('only treats "like" as a filler when it is said as an aside', () => {
    expect(findFillers(speak('I like this camera a lot.'), S)).toHaveLength(0)
    expect(findFillers(speak('things I like.'), S)).toHaveLength(0)
    const t = speak('it was, like, so good.')
    const cuts = findFillers(t, S)
    expect(keptText(t, cuts)).toBe('it was, so good.')
  })

  it('catches multi-word fillers followed by a pause or comma, not in normal use', () => {
    expect(findFillers(speak('I kind of like it.'), S)).toHaveLength(0)
    const t = speak('and you know, it just worked.')
    expect(keptText(t, findFillers(t, S))).toBe('and it just worked.')
    const t2 = speak('I mean [0.4] this is the one.')
    expect(keptText(t2, findFillers(t2, S))).toBe('this is the one.')
  })

  it('respects the configured filler list', () => {
    const t = speak('so um yeah')
    expect(findFillers(t, { ...S, fillerWords: ['uh'] })).toHaveLength(0)
  })
})

describe('findVoicedGaps', () => {
  it('flags a gap with sound in it (an "um" Whisper dropped) but not a silent one', () => {
    const t = speak('so today [0.8] we start [0.8] now.')
    const [, today, we, start, now] = t.words
    // ffmpeg found the second gap silent, the first one not.
    const silences = [{ start: start!.end, end: now!.start }]
    const cuts = findVoicedGaps(t, silences, S)
    expect(cuts).toHaveLength(1)
    expect(cuts[0]!.sourceStart).toBeCloseTo(today!.end + S.padding, 3)
    expect(cuts[0]!.sourceEnd).toBeCloseTo(we!.start - S.padding, 3)
    expect(cuts[0]!.confidence).toBeLessThan(0.5)
  })
})

describe('findStutters', () => {
  it('removes repeated words and keeps the last one', () => {
    const t = speak('I- I- I think this works.')
    const cuts = findStutters(t, S)
    expect(cuts).toHaveLength(1)
    expect(cuts[0]!.reason).toBe('stutter')
    expect(cuts[0]!.note).toContain('said 3 times')
    expect(keptText(t, cuts)).toBe('I think this works.')
    expect(clipsKeptWords(t, cuts)).toBe(false)
  })

  it('removes a repeated word pair', () => {
    const t = speak('and then and then we left.')
    expect(keptText(t, findStutters(t, S))).toBe('and then we left.')
  })

  it('removes repeated cut-off starts ("th- th- that")', () => {
    const t = speak('so th- th- that is it')
    const cuts = findStutters(t, S)
    expect(keptText(t, cuts)).toBe('so that is it')
  })

  it('removes a cut-off start of the next word', () => {
    const t = speak('check th- this out')
    const cuts = findStutters(t, S)
    expect(keptText(t, cuts)).toBe('check this out')
    expect(cuts[0]!.note).toContain('kept "this"')
  })

  it('leaves intentional doubles alone and is unsure about grammatical ones', () => {
    expect(findStutters(speak('it is very very good, no no no.'), S)).toHaveLength(0)
    const cuts = findStutters(speak('I know that that works.'), S)
    expect(cuts).toHaveLength(1)
    expect(cuts[0]!.confidence).toBeLessThanOrEqual(0.5)
  })

  it('does not join repeats separated by a long pause', () => {
    expect(findStutters(speak('go there. [1.5] there is more.'), S)).toHaveLength(0)
  })
})

describe('findRetakes', () => {
  it('keeps the last take when the first one was abandoned', () => {
    const t = speak(
      'so today I am gonna show you how I- [0.6] so today I am going to show you my desk setup. [0.8] first the chair.',
    )
    const groups = findRetakes(t, S)
    expect(groups).toHaveLength(1)
    expect(groups[0]!.takes).toHaveLength(2)
    expect(groups[0]!.keep).toBe(1)
    expect(groups[0]!.takes[1]!.text).toBe('so today I am going to show you my desk setup.')
    const cuts = retakesToCuts(t, findRetakeSpans(t, S), S)
    expect(cuts).toHaveLength(1)
    expect(cuts[0]!.reason).toBe('retake')
    expect(cuts[0]!.confidence).toBeGreaterThanOrEqual(0.8)
    expect(keptText(t, cuts)).toBe('so today I am going to show you my desk setup. first the chair.')
    expect(clipsKeptWords(t, cuts)).toBe(false)
  })

  it('handles three attempts and fillers between them', () => {
    const t = speak(
      'the best part is, um, [0.4] the best part is the the- [0.5] the best part is the price. [1.0] it is cheap.',
    )
    const spans = findRetakeSpans(t, S)
    expect(spans).toHaveLength(1)
    expect(spans[0]!.takes).toHaveLength(3)
    expect(spans[0]!.keep).toBe(2)
    const cuts = retakesToCuts(t, spans, S)
    expect(cuts).toHaveLength(2)
    expect(cuts[0]!.note).toContain('take 1 of 3')
    expect(keptText(t, cuts)).toBe('um, the best part is the price. it is cheap.')
  })

  it('keeps an earlier take when the later one is the fumbled one', () => {
    const t = speak('this is my favourite lens. [0.6] this is my, um, favour- uh. [1.0] anyway.')
    const groups = findRetakes(t, S)
    expect(groups).toHaveLength(1)
    expect(groups[0]!.keep).toBe(0)
  })

  it('keeps the longer complete take when both are complete', () => {
    const t = speak('hey guys, welcome back. [0.5] hey guys, welcome back to the channel. [0.8] today')
    const [g] = findRetakeSpans(t, S)
    expect(g!.keep).toBe(1)
    expect(g!.confidence).toBeLessThan(0.8)
  })

  it('copes with Whisper-style text: leading spaces, ellipses, curly apostrophes', () => {
    const t = speak('So today I’m… so today I’m gonna review this mic. [0.8] It is great.')
    t.words = t.words.map((w) => ({ ...w, text: ` ${w.text}` }))
    const groups = findRetakes(t, S)
    expect(groups).toHaveLength(1)
    expect(groups[0]!.takes[0]!.text).toBe('So today I’m…')
    expect(groups[0]!.keep).toBe(1)
  })

  it('does not treat two sentences that start the same way as a retake', () => {
    const t = speak('I went to the store and bought milk. [0.4] I went to the gym after that.')
    expect(findRetakes(t, S)).toHaveLength(0)
  })

  it('does not treat a fumble in a different second sentence as a retake', () => {
    const t = speak('I went to the store and bought milk. [0.4] I went to the, um, gym after that.')
    expect(findRetakes(t, S)).toHaveLength(0)
  })

  it('needs a phrase boundary before the restart', () => {
    const t = speak('the way you do it is the way you do it best')
    expect(findRetakes(t, S)).toHaveLength(0)
  })

  it('finds separate retakes of separate lines', () => {
    const t = speak(
      'my name is Josh and I- [0.5] my name is Josh and I make videos. [1.0] this one is about, uh, [0.5] this one is about editing.',
    )
    const groups = findRetakes(t, S)
    expect(groups).toHaveLength(2)
    const cuts = retakesToCuts(t, findRetakeSpans(t, S), S)
    // The "uh" between takes is the filler pass's job.
    expect(keptText(t, cuts)).toBe('my name is Josh and I make videos. uh, this one is about editing.')
  })
})

describe('silencesToCuts', () => {
  it('cuts long silences minus padding and ignores short ones', () => {
    const cuts = silencesToCuts(
      'med_a',
      [
        { start: 2, end: 3 },
        { start: 5, end: 5.2 },
      ],
      S,
      { makeId },
    )
    expect(cuts).toHaveLength(1)
    expect(cuts[0]).toMatchObject({ sourceStart: 2.06, sourceEnd: 2.94, reason: 'silence' })
    expect(cuts[0]!.note).toBe('1.0s pause')
  })

  it('cuts flush at the start and end of the file and marks dead air', () => {
    const cuts = silencesToCuts(
      'med_a',
      [
        { start: 0, end: 1.2 },
        { start: 9, end: 10 },
      ],
      S,
      { duration: 10 },
    )
    expect(cuts.map((c) => [c.sourceStart, c.sourceEnd, c.reason])).toEqual([
      [0, 1.2 - S.padding, 'dead-air-start'],
      [9 + S.padding, 10, 'dead-air-end'],
    ])
  })

  it('never cuts into a word ffmpeg thought was silent', () => {
    const t = speak('[1.0] whisper quietly [1.0] okay')
    const quiet = t.words[1]!
    const cuts = silencesToCuts('med_a', [{ start: t.words[0]!.end, end: t.words[2]!.start }], S, {
      words: t.words,
    })
    for (const c of cuts) {
      expect(c.sourceEnd <= quiet.start - S.padding || c.sourceStart >= quiet.end + S.padding).toBe(true)
    }
    expect(clipsKeptWords(t, cuts)).toBe(false)
  })
})

describe('wordGapSilences and deadAirCuts', () => {
  it('finds pauses between words and at the edges', () => {
    const t = speak('[1.0] hello [0.5] there')
    expect(wordGapSilences(t, 0.35, 3)).toEqual([
      { start: 0, end: 1 },
      { start: 1.3, end: 1.8 },
      { start: 2.1, end: 3 },
    ])
  })

  it('cuts footage before the first and after the last word', () => {
    const t = speak('[2.0] hi there')
    const cuts = deadAirCuts(t, S, 6)
    expect(cuts.map((c) => c.reason)).toEqual(['dead-air-start', 'dead-air-end'])
    expect(cuts[0]!.sourceEnd).toBeCloseTo(2 - S.padding, 3)
    expect(cuts[1]!.sourceEnd).toBe(6)
  })
})

describe('mergeSuggestions', () => {
  const sug = (
    start: number,
    end: number,
    reason: CutSuggestion['reason'],
    confidence = 0.9,
  ): CutSuggestion => ({
    id: `sug_${start}`,
    mediaId: 'med_a',
    sourceStart: start,
    sourceEnd: end,
    reason,
    confidence,
    note: `${reason} ${start}`,
  })

  it('unions overlapping cuts, keeps the most specific reason and all notes', () => {
    const out = mergeSuggestions([sug(1, 2, 'silence'), sug(1.5, 3, 'retake', 0.6), sug(5, 6, 'filler')])
    expect(out).toHaveLength(2)
    expect(out[0]).toMatchObject({ sourceStart: 1, sourceEnd: 3, reason: 'retake' })
    expect(out[0]!.note).toBe('retake 1.5; silence 1')
    expect(out[0]!.confidence).toBe(0.9)
  })

  it('output never overlaps and is sorted', () => {
    const out = mergeSuggestions([sug(4, 5, 'filler'), sug(0, 1, 'silence'), sug(0.5, 4.2, 'stutter')])
    expect(out).toHaveLength(1)
    for (let i = 1; i < out.length; i++) expect(out[i]!.sourceStart).toBeGreaterThan(out[i - 1]!.sourceEnd)
  })

  it('joins cuts across a tiny gap only when no kept word is in it', () => {
    const list = [sug(1, 2, 'silence'), sug(2.05, 3, 'filler')]
    expect(mergeSuggestions(list, { gap: 0.1 })).toHaveLength(1)
    expect(mergeSuggestions(list, { gap: 0.1, protect: [{ start: 2.01, end: 2.04 }] })).toHaveLength(2)
    expect(mergeSuggestions(list)).toHaveLength(2)
  })

  it('keeps media files apart', () => {
    const other = { ...sug(1, 2, 'silence'), mediaId: 'med_b' }
    expect(mergeSuggestions([sug(1, 2, 'silence'), other])).toHaveLength(2)
  })
})
