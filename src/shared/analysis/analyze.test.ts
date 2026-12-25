import { describe, expect, it } from 'vitest'
import { AnalysisResult, EditList } from '../schema'
import { analyze, resolveSettings, suggestionsToEditOps } from './analyze'
import { clipsKeptWords, keptText, speak } from './testing'

const now = (): string => '2026-01-01T00:00:00.000Z'

describe('analyze', () => {
  const script =
    '[1.5] so um today I am gonna show you how I- [0.7] so today I am going to show you my desk setup. ' +
    '[0.9] the the chair is, like, really comfy. [1.2] and th- that is it. [2.0]'
  const t = speak(script)
  const duration = t.words[t.words.length - 1]!.end + 2

  it('produces a valid, merged, non-overlapping cut list with a reason and note per cut', () => {
    const res = analyze({ mediaId: 'med_a', duration, transcript: t, silences: null, now })
    expect(() => AnalysisResult.parse(res)).not.toThrow()
    const cuts = res.suggestions
    for (let i = 1; i < cuts.length; i++) expect(cuts[i]!.sourceStart).toBeGreaterThan(cuts[i - 1]!.sourceEnd)
    expect(cuts.every((c) => c.note && c.note.length > 0)).toBe(true)
    expect(cuts.every((c) => c.sourceEnd <= duration)).toBe(true)
    expect(new Set(cuts.map((c) => c.reason))).toEqual(
      new Set(['retake', 'stutter', 'filler', 'silence', 'dead-air-end']),
    )
    // The opening dead air runs straight into the abandoned first take: one cut, both notes.
    expect(cuts[0]).toMatchObject({ sourceStart: 0, reason: 'retake' })
    expect(cuts[0]!.note).toMatch(/take 1 of 2.*; .*(before the first word|at the start)/)
    expect(keptText(t, cuts)).toBe(
      'so today I am going to show you my desk setup. the chair is, really comfy. and that is it.',
    )
    expect(clipsKeptWords(t, cuts)).toBe(false)
    expect(res.retakes).toHaveLength(1)
    expect(res.retakes[0]!.keep).toBe(1)
  })

  it('uses measured silences and flags voiced gaps when ffmpeg ran', () => {
    const t2 = speak('hello there [0.8] friend.')
    const [, there, friend] = t2.words
    // ffmpeg heard sound in the gap: no silence reported there.
    const res = analyze({ mediaId: 'med_a', duration: friend!.end, transcript: t2, silences: [], now })
    expect(res.silences).toEqual([])
    expect(res.suggestions).toHaveLength(1)
    expect(res.suggestions[0]).toMatchObject({ reason: 'filler' })
    expect(res.suggestions[0]!.sourceStart).toBeGreaterThan(there!.end)
    expect(res.suggestions[0]!.note).toContain("isn't in the transcript")
  })

  it('cuts silences alone when there is no transcript', () => {
    const res = analyze({
      mediaId: 'med_b',
      duration: 10,
      transcript: null,
      silences: [
        { start: 0, end: 1 },
        { start: 4, end: 5 },
        { start: 6, end: 6.2 },
      ],
      now,
    })
    expect(res.suggestions.map((c) => [c.sourceStart, c.sourceEnd, c.reason])).toEqual([
      [0, 0.94, 'dead-air-start'],
      [4.06, 4.94, 'silence'],
    ])
    expect(res.retakes).toEqual([])
  })

  it('honours settings', () => {
    const res = analyze({
      mediaId: 'med_a',
      duration,
      transcript: t,
      silences: null,
      settings: { detectRetakes: false, minSilence: 5 },
      now,
    })
    expect(res.retakes).toEqual([])
    expect(res.suggestions.some((c) => c.reason === 'retake' || c.reason === 'silence')).toBe(false)
  })

  it('returns nothing for silent-free media without speech', () => {
    const res = analyze({ mediaId: 'med_c', duration: 5, transcript: null, silences: [], now })
    expect(res.suggestions).toEqual([])
  })

  it('resolves default settings', () => {
    expect(resolveSettings()).toMatchObject({ minSilence: 0.35, padding: 0.06, detectRetakes: true })
    expect(resolveSettings({ padding: 0.1 }).padding).toBe(0.1)
  })
})

describe('suggestionsToEditOps', () => {
  it('turns suggestions into valid cutSource ops, filtered by confidence and reason', () => {
    const t = speak('[1.0] so um I I think [1.0] yes.')
    const res = analyze({ mediaId: 'med_a', duration: 4, transcript: t, silences: null, now })
    const ops = suggestionsToEditOps(res.suggestions)
    expect(ops).toHaveLength(res.suggestions.length)
    expect(() => EditList.parse({ summary: 'auto-cut', ops })).not.toThrow()
    expect(ops[0]).toMatchObject({ op: 'cutSource', mediaId: 'med_a' })
    const onlyFillers = suggestionsToEditOps(res.suggestions, { reasons: ['filler'] })
    expect(onlyFillers.every((o) => o.op === 'cutSource' && o.cause === 'filler')).toBe(true)
    expect(suggestionsToEditOps(res.suggestions, { minConfidence: 1.01 })).toEqual([])
  })
})
