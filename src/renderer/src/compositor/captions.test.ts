import { describe, expect, it } from 'vitest'
import {
  activeCue,
  activeWordIndex,
  drawCaptions,
  emojiPopScale,
  isEmojiWord,
  wordPopScale,
} from './captions'
import { captionTrack, dcFor, twoClipProject } from './testing/helpers'

const cues = captionTrack().cues

describe('activeCue', () => {
  it('finds the cue on screen and nothing in the gaps', () => {
    expect(activeCue(cues, 0)?.id).toBe('cue_1')
    expect(activeCue(cues, 1.49)?.id).toBe('cue_1')
    expect(activeCue(cues, 1.7)).toBeUndefined()
    expect(activeCue(cues, 2.5)?.id).toBe('cue_2')
    expect(activeCue(cues, 3)).toBeUndefined()
    expect(activeCue([], 1)).toBeUndefined()
  })
})

describe('activeWordIndex', () => {
  it('tracks the spoken word and holds it through short pauses', () => {
    const cue = cues[0]!
    expect(activeWordIndex(cue, 0.1)).toBe(0)
    expect(activeWordIndex(cue, 0.45)).toBe(0)
    expect(activeWordIndex(cue, 0.6)).toBe(1)
    expect(activeWordIndex(cue, 1.45)).toBe(2)
    expect(activeWordIndex({ ...cue, words: [{ text: 'x', start: 0.2, end: 0.3 }] }, 0.1)).toBe(-1)
  })
})

function draw(time: number, over: Parameters<typeof captionTrack>[0] = {}) {
  const { dc, fake } = dcFor(twoClipProject(), time)
  drawCaptions(dc, captionTrack(over))
  return fake.calls('fillText')
}

describe('drawCaptions', () => {
  it('word mode highlights and pops the spoken word', () => {
    const t = draw(0.6)
    expect(t.map((o) => [o.args[0], o.fillStyle])).toEqual([
      ['this', '#ffffff'],
      ['is', '#ffe600'],
      ['wild', '#ffffff'],
    ])
    expect(t[1]!.m[0]).toBeGreaterThan(t[0]!.m[0])
  })

  it('phrase mode colours the spoken word without scaling', () => {
    const t = draw(0.6, { mode: 'phrase' })
    expect(t[1]!.fillStyle).toBe('#ffe600')
    expect(t[1]!.m[0]).toBeCloseTo(t[0]!.m[0])
  })

  it('sits at the track y and respects uppercase', () => {
    const t = draw(1, { y: 0.8, style: { ...captionTrack().style, uppercase: true } })
    expect(t[0]!.args[0]).toBe('THIS')
    expect(t[0]!.m[5]).toBeCloseTo(0.8 * 1920)
  })

  it('falls back to cue text without highlight when a cue has no word timings', () => {
    const t = draw(2.5)
    expect(t.map((o) => o.args[0])).toEqual(['no', 'way'])
    expect(t.every((o) => o.fillStyle === '#ffffff')).toBe(true)
  })

  it('draws nothing when disabled or between cues', () => {
    expect(draw(0.5, { enabled: false })).toHaveLength(0)
    expect(draw(1.8)).toHaveLength(0)
  })

  it('word pop settles after the onset', () => {
    expect(wordPopScale(0)).toBeCloseTo(1.14)
    expect(wordPopScale(1)).toBeCloseTo(1.06)
  })
})

describe('karaoke and emoji captions', () => {
  it('fills words as they are spoken and keeps finished words lit', () => {
    // at 0.95 s: "this" and "is" are said, "wild" (0.9–1.4) is 10% through
    const { dc, fake } = dcFor(twoClipProject(), 0.95)
    drawCaptions(dc, captionTrack({ animation: 'karaoke' }))
    const t = fake.calls('fillText').map((o) => [o.args[0], o.fillStyle])
    expect(t).toEqual([
      ['this', '#ffe600'],
      ['is', '#ffe600'],
      ['wild', '#ffffff'],
      ['wild', '#ffe600'],
    ])
    expect(fake.calls('clip')).toHaveLength(1)
  })

  it('recognises emoji words', () => {
    expect(isEmojiWord('🔥')).toBe(true)
    expect(isEmojiWord('😂😂')).toBe(true)
    expect(isEmojiWord('👍🏽')).toBe(true)
    expect(isEmojiWord('fire')).toBe(false)
    expect(isEmojiWord('wow!')).toBe(false)
  })

  it('pops emoji bigger once spoken, even in phrase mode', () => {
    const cue = {
      id: 'e',
      start: 0,
      end: 2,
      text: 'so good 🔥',
      words: [
        { text: 'so', start: 0, end: 0.3 },
        { text: 'good', start: 0.35, end: 0.7 },
        { text: '🔥', start: 0.8, end: 1.2 },
      ],
    }
    const scaleOf = (t: number) => {
      const { dc, fake } = dcFor(twoClipProject(), t)
      drawCaptions(dc, captionTrack({ mode: 'phrase', cues: [cue] }))
      return fake.calls('fillText')[2]!.m[0]
    }
    expect(scaleOf(0.5)).toBeCloseTo(1)
    expect(scaleOf(0.8)).toBeCloseTo(1.6)
    expect(scaleOf(1.5)).toBeCloseTo(1.25)
    expect(emojiPopScale(10)).toBeCloseTo(1.25)
  })
})
