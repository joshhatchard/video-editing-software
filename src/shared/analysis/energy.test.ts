import { describe, expect, it } from 'vitest'
import type { CutSuggestion } from '../schema'
import { quietestNear, snapCutsToQuiet, type Envelope } from './energy'

/** 10 ms envelope: loud (-20 dB) except the given quiet stretches (-60 dB). */
function env(seconds: number, quiet: [number, number][]): Envelope {
  const db = Array.from({ length: Math.round(seconds * 100) }, (_, i) =>
    quiet.some(([a, b]) => i / 100 >= a && i / 100 < b) ? -60 : -20,
  )
  return { step: 0.01, db }
}

const cut = (start: number, end: number, reason: CutSuggestion['reason'] = 'filler'): CutSuggestion => ({
  id: 'sug_1',
  mediaId: 'med_a',
  sourceStart: start,
  sourceEnd: end,
  reason,
  confidence: 0.9,
})

describe('quietestNear', () => {
  it('lands in the middle of the nearby quiet stretch', () => {
    expect(quietestNear(env(3, [[1.0, 1.06]]), 1.1, 0.12)).toBeCloseTo(1.03, 2)
  })

  it('stays put when nothing is quieter', () => {
    expect(quietestNear(env(3, []), 1.1, 0.12)).toBe(1.1)
  })
})

describe('snapCutsToQuiet', () => {
  it('moves transcript-based edges into a nearby measured silence, padding inside it', () => {
    const [c] = snapCutsToQuiet([cut(1.05, 2.0)], undefined, {
      silences: [
        { start: 0.9, end: 1.0 },
        { start: 2.05, end: 2.4 },
      ],
      padding: 0.04,
    })
    expect(c).toMatchObject({ sourceStart: 0.94, sourceEnd: 2.36 })
  })

  it('uses the loudness envelope when there is no pause nearby', () => {
    const [c] = snapCutsToQuiet(
      [cut(1.08, 2.0)],
      env(3, [
        [1.03, 1.05],
        [1.96, 1.98],
      ]),
    )
    expect(c!.sourceStart).toBeCloseTo(1.04, 2)
    expect(c!.sourceEnd).toBeCloseTo(1.97, 2)
  })

  it('leaves silence cuts, file edges and collapsing cuts alone', () => {
    const e = env(3, [[1.5, 1.52]])
    expect(snapCutsToQuiet([cut(1.45, 1.55, 'silence')], e)[0]).toMatchObject({
      sourceStart: 1.45,
      sourceEnd: 1.55,
    })
    expect(snapCutsToQuiet([cut(0, 1.55)], e, { duration: 3 })[0]!.sourceStart).toBe(0)
    expect(snapCutsToQuiet([cut(1.49, 1.53)], e)[0]).toMatchObject({ sourceStart: 1.49, sourceEnd: 1.53 })
  })
})
