import { describe, expect, it } from 'vitest'
import type { Project } from '../schema'
import { applyEditList } from './applyEditList'
import { buildCaptionCues, groupCues, refreshCaptions, timelineWords } from './captions'
import { projectProblems } from './invariants'
import { fakeMediaClip, fakeProject, fakeTranscript, spacedWords } from './testing'

const SCRIPT =
  'So today I want to show you this app. It cuts my videos, adds captions, and it is honestly wild.'

/** fakeProject with the script spoken from 1.0 s, one word every 0.4 s (word i spans 1 + 0.4i .. 1.4 + 0.4i). */
function talking(): Project {
  const p = fakeProject()
  p.transcripts.med_a = fakeTranscript('med_a', spacedWords(SCRIPT, 1))
  return p
}
const texts = (p: Project, mode: 'word' | 'phrase' = 'word') => buildCaptionCues(p, mode).map((c) => c.text)
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe('buildCaptionCues', () => {
  it('word mode: three words at a time, breaking at sentence ends', () => {
    expect(texts(talking())).toEqual([
      'So today I',
      'want to show',
      'you this app.',
      'It cuts my',
      'videos, adds captions,',
      'and it is',
      'honestly wild.',
    ])
  })

  it('word mode respects maxWordsPerCue', () => {
    expect(buildCaptionCues(talking(), 'word', 1)).toHaveLength(20)
    expect(buildCaptionCues(talking(), 'word', 5)[0]!.text).toBe('So today I want to')
  })

  it('phrase mode: a sentence at a time, long ones split at a clause', () => {
    expect(texts(talking(), 'phrase')).toEqual([
      'So today I want to show you this app.',
      'It cuts my videos, adds captions,',
      'and it is honestly wild.',
    ])
  })

  it('phrase mode caps words and seconds', () => {
    const p = fakeProject()
    p.transcripts.med_a = fakeTranscript('med_a', spacedWords('a b c d e f g h i j k l m n', 0, 0.2))
    expect(buildCaptionCues(p, 'phrase').map((c) => c.words.length)).toEqual([10, 4])
    expect(buildCaptionCues(p, 'phrase', 3, { maxPhraseSeconds: 1 }).map((c) => c.words.length)).toEqual([
      5, 5, 4,
    ])
  })

  it('a long pause starts a new cue, and short gaps are held so captions do not flicker', () => {
    const p = fakeProject()
    p.transcripts.med_a = fakeTranscript('med_a', [
      ['one', 0, 0.3],
      ['two', 1.5, 1.8], // 1.2 s pause
      ['three', 1.8, 2.1],
      ['four', 2.1, 2.4],
      ['five', 2.6, 2.9], // 0.2 s gap: hold
      ['six', 3.4, 3.7], // 0.5 s gap: no hold
    ])
    const cues = buildCaptionCues(p, 'word', 3)
    expect(cues.map((c) => c.text)).toEqual(['one', 'two three four', 'five six'])
    close(cues[0]!.end, 0.3) // not held across the long pause
    close(cues[1]!.end, 2.6) // held to the next cue
    const words = groupCues(
      [
        { key: 'k1', text: 'a', start: 0, end: 0.3 },
        { key: 'k2', text: 'b', start: 0.8, end: 1 },
      ],
      'word',
      1,
    )
    close(words[0]!.end, 0.3)
  })

  it('cues are sorted, never overlap and keep their words inside', () => {
    const p = talking()
    p.captions = [] // projectProblems checks cues on caption tracks; check directly here
    for (const mode of ['word', 'phrase'] as const) {
      const cues = buildCaptionCues(p, mode)
      cues.forEach((c, i) => {
        expect(c.end).toBeGreaterThan(c.start)
        if (i > 0) expect(c.start).toBeGreaterThanOrEqual(cues[i - 1]!.end - 1e-9)
        for (const w of c.words) {
          expect(w.start).toBeGreaterThanOrEqual(c.start - 1e-9)
          expect(w.end).toBeLessThanOrEqual(c.end + 1e-9)
        }
      })
    }
  })

  it('follows a cut: removed words vanish, later words move up, untouched cue ids stay', () => {
    const before = buildCaptionCues(talking(), 'word')
    const { project } = applyEditList(talking(), [
      { op: 'cutSource', mediaId: 'med_a', sourceStart: 2.2, sourceEnd: 3.0 }, // "want to"
    ])
    const after = buildCaptionCues(project, 'word')
    expect(after.map((c) => c.text).join(' ')).toBe(SCRIPT.replace('want to ', ''))
    expect(after[0]).toEqual(before[0])
    expect(after[1]!.text).toBe('show you this')
    close(after[1]!.start, 2.2) // was 3.0 in source, the cut is 0.8 s
    close(after.at(-1)!.end, 8.2)
  })

  it('keeps or drops a word whole when a cut clips its edge', () => {
    // "want" is 2.2–2.6 in source, middle 2.4.
    const dropped = applyEditList(talking(), [
      { op: 'cutSource', mediaId: 'med_a', sourceStart: 2.3, sourceEnd: 3.0 },
    ]).project
    expect(timelineWords(dropped).map((w) => w.text)).not.toContain('want')
    const kept = applyEditList(talking(), [
      { op: 'cutSource', mediaId: 'med_a', sourceStart: 2.45, sourceEnd: 3.0 },
    ]).project
    const want = timelineWords(kept).find((w) => w.text === 'want')!
    close(want.start, 2.2)
    close(want.end, 2.45) // clamped to where the clip ends
  })

  it('maps through speed and sourceIn', () => {
    const p = talking()
    // Source 5.0–9.0 played at 2x from timeline 10.
    p.tracks[0]!.clips = [fakeMediaClip({ id: 'c', start: 10, duration: 2, sourceIn: 5, speed: 2 })]
    const words = timelineWords(p)
    expect(words.map((w) => w.text)).toEqual(SCRIPT.split(' ').slice(10)) // from "cuts" (5.0–5.4) on
    const videos = words.find((w) => w.text === 'videos,')! // 5.8–6.2 in source
    close(videos.start, 10.4)
    close(videos.end, 10.6)
  })

  it('footage used twice gives captions twice with unique ids', () => {
    const p = talking()
    p.tracks[0]!.clips = [
      fakeMediaClip({ id: 'c1', start: 0, duration: 2, sourceIn: 1 }),
      fakeMediaClip({ id: 'c2', start: 2, duration: 2, sourceIn: 1 }),
    ]
    const cues = buildCaptionCues(p, 'word')
    expect(cues.map((c) => c.text)).toEqual(['So today I', 'want to', 'So today I', 'want to']) // no cue runs across the jump back
    expect(new Set(cues.map((c) => c.id)).size).toBe(4)
  })

  it('breaks cues at a cut that removed a retake, not at one that removed a filler', () => {
    const p = fakeProject()
    p.transcripts.med_a = fakeTranscript('med_a', [
      ['I', 0, 0.3],
      ['um', 0.3, 0.6],
      ['love', 0.6, 0.9],
      ['this', 0.9, 1.2],
      ['so', 1.2, 1.5],
      ['I', 1.5, 1.8], // retake starts...
      ['love', 1.8, 2.1],
      ['this', 2.1, 2.4],
      ['app', 2.4, 2.7],
    ])
    const filler = applyEditList(p, [
      { op: 'cutSource', mediaId: 'med_a', sourceStart: 0.3, sourceEnd: 0.6 },
    ]).project
    expect(buildCaptionCues(filler, 'word', 3)[0]!.text).toBe('I love this')
    const retake = applyEditList(p, [
      { op: 'cutSource', mediaId: 'med_a', sourceStart: 0.3, sourceEnd: 1.5 },
    ]).project
    const cues = buildCaptionCues(retake, 'word', 4).map((c) => c.text)
    expect(cues).toEqual(['I', 'I love this app']) // the 1.2 s removal ends the first cue
  })

  it('ignores clips without transcripts, text clips and blank words', () => {
    const p = fakeProject()
    p.transcripts.med_a = fakeTranscript('med_a', [
      [' hi ', 0, 0.3],
      ['  ', 0.3, 0.5],
      ['there', 0.5, 0.8],
    ])
    expect(texts(p)).toEqual(['hi there'])
    expect(buildCaptionCues(fakeProject(), 'word')).toEqual([])
  })
})

describe('setCaptions and captions that follow edits', () => {
  const cap = (p: Project) => p.captions[0]!

  it('turns captions on with cues built from the transcript', () => {
    const { project, results } = applyEditList(talking(), [{ op: 'setCaptions', enabled: true }])
    expect(results[0]).toMatchObject({ ok: true })
    expect(project.captions).toHaveLength(1)
    expect(cap(project)).toMatchObject({ enabled: true, mode: 'word', highlightColor: '#ffe600', y: 0.72 })
    expect(cap(project).cues).toHaveLength(7)
    expect(projectProblems(project)).toEqual([])
  })

  it('applies mode, style, highlight and position, and keeps cues when turned off', () => {
    let p = applyEditList(talking(), [
      {
        op: 'setCaptions',
        enabled: true,
        mode: 'phrase',
        style: { uppercase: true },
        highlightColor: '#00ff88',
        y: 0.5,
      },
    ]).project
    expect(cap(p)).toMatchObject({ mode: 'phrase', highlightColor: '#00ff88', y: 0.5 })
    expect(cap(p).style.uppercase).toBe(true)
    expect(cap(p).cues).toHaveLength(3)
    p = applyEditList(p, [{ op: 'setCaptions', enabled: false }]).project
    expect(cap(p).enabled).toBe(false)
    expect(cap(p).cues).toHaveLength(3)
  })

  it('cues follow a later cut automatically', () => {
    let p = applyEditList(talking(), [{ op: 'setCaptions', enabled: true }]).project
    p = applyEditList(p, [{ op: 'cutSource', mediaId: 'med_a', sourceStart: 2.2, sourceEnd: 3.0 }]).project
    expect(
      cap(p)
        .cues.map((c) => c.text)
        .join(' '),
    ).not.toMatch(/want/)
    expect(projectProblems(p)).toEqual([])
  })

  it('cues follow ops in the same list as setCaptions', () => {
    const { project } = applyEditList(talking(), [
      { op: 'setCaptions', enabled: true },
      { op: 'cutSource', mediaId: 'med_a', sourceStart: 2.2, sourceEnd: 3.0 },
    ])
    expect(
      cap(project)
        .cues.map((c) => c.text)
        .join(' '),
    ).toBe(SCRIPT.replace('want to ', ''))
  })

  it('hand-edited cues are left alone until the mode changes', () => {
    let p = applyEditList(talking(), [{ op: 'setCaptions', enabled: true }]).project
    p = { ...p, captions: [{ ...cap(p), manuallyEdited: true, cues: [cap(p).cues[0]!] }] }
    p = applyEditList(p, [{ op: 'cutSource', mediaId: 'med_a', sourceStart: 5, sourceEnd: 6 }]).project
    expect(cap(p).cues).toHaveLength(1)
    p = applyEditList(p, [{ op: 'setCaptions', enabled: true, mode: 'phrase' }]).project
    expect(cap(p).manuallyEdited).toBe(false)
    expect(cap(p).cues.length).toBeGreaterThan(1)
  })

  it('a bad highlight colour fails without creating a track', () => {
    const { project, results } = applyEditList(talking(), [
      { op: 'setCaptions', enabled: true, highlightColor: 'yellow' },
    ])
    expect(results[0]).toMatchObject({ ok: false })
    expect(project.captions).toHaveLength(0)
  })

  it('refreshCaptions fills cues once a transcript arrives and is a no-op otherwise', () => {
    const noTranscript = applyEditList(fakeProject(), [{ op: 'setCaptions', enabled: true }]).project
    expect(cap(noTranscript).cues).toEqual([])
    expect(refreshCaptions(noTranscript)).toBe(noTranscript)
    const withTranscript = {
      ...noTranscript,
      transcripts: { med_a: fakeTranscript('med_a', spacedWords(SCRIPT, 1)) },
    }
    expect(cap(refreshCaptions(withTranscript)).cues).toHaveLength(7)
  })
})
