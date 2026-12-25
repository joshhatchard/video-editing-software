import { describe, expect, it } from 'vitest'
import type { EditOp, Keyframe, Project } from '../schema'
import { applyEditList } from './applyEditList'
import { projectProblems } from './invariants'
import { addMediaAssets } from './media'
import { fakeAsset, fakeMediaClip, fakeProject, fakeTranscript, spacedWords } from './testing'

describe('op safety', () => {
  it('an op that fails halfway leaves no partial change', () => {
    const p = fakeProject()
    // trimClip changes start and duration before discovering nothing is left.
    const { project, results } = applyEditList(p, [{ op: 'trimClip', clipId: 'clip_main', start: 30 }])
    expect(results[0]).toMatchObject({ ok: false })
    expect(project).toBe(p)
  })

  it('rejects an op that would overlap clips on a track', () => {
    const p = applyEditList(fakeProject(), [{ op: 'splitClip', clipId: 'clip_main', at: 10 }]).project
    const left = p.tracks[0]!.clips[0]!
    const r = applyEditList(p, [{ op: 'trimClip', clipId: left.id, duration: 12 }])
    expect(r.results[0]).toMatchObject({ ok: false })
    expect(r.results[0]!.error).toMatch(/overlaps/)
  })

  it('does not blame a new op for a track that was already broken', () => {
    const p = fakeProject()
    p.tracks[1]!.clips.push(
      fakeMediaClip({ id: 'x1', start: 0, duration: 5 }),
      fakeMediaClip({ id: 'x2', start: 2, duration: 5 }),
    )
    const r = applyEditList(p, [{ op: 'splitClip', clipId: 'clip_main', at: 3 }])
    expect(r.results[0]).toMatchObject({ ok: true })
  })

  it('projectProblems spots overlaps, bad sources, dangling transitions and cue overlaps', () => {
    const p = fakeProject()
    p.tracks[0]!.clips.push(fakeMediaClip({ id: 'late', start: 20, duration: 20, sourceIn: 20 }))
    p.transitions.push({
      id: 'tr_x',
      type: 'fade',
      trackId: p.tracks[0]!.id,
      fromClipId: 'clip_main',
      toClipId: 'gone',
      duration: 0.3,
      params: {},
    })
    p.captions.push({
      id: 'cap_x',
      enabled: true,
      mode: 'word',
      style: {} as never,
      highlightColor: '#ffe600',
      y: 0.7,
      maxWordsPerCue: 3,
      animation: 'pop',
      manuallyEdited: false,
      cues: [
        { id: 'c1', start: 0, end: 2, text: 'a', words: [] },
        { id: 'c2', start: 1, end: 3, text: 'b', words: [] },
      ],
    })
    const problems = projectProblems(p).join('\n')
    expect(problems).toMatch(/overlaps clip_main/)
    expect(problems).toMatch(/plays past the end/)
    expect(problems).toMatch(/missing clip/)
    expect(problems).toMatch(/cue c2 overlaps/)
    expect(projectProblems(fakeProject())).toEqual([])
  })
})

/** Tiny deterministic PRNG so the random-edit test is repeatable. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296
    return seed / 4294967296
  }
}

describe('random edit sequences', () => {
  it.each([1, 7, 42, 99, 2026])('never break the invariants (seed %i)', (seed) => {
    const rand = rng(seed)
    const pick = <T>(xs: T[]): T => xs[Math.floor(rand() * xs.length)]!
    const num = (max: number) => Math.round(rand() * max * 100) / 100
    const base = fakeProject()
    base.transcripts = { med_a: fakeTranscript('med_a', spacedWords('word '.repeat(70).trim(), 0.5, 0.4)) }
    let p: Project = addMediaAssets(base, [
      { ...fakeAsset('med_meme', 3), role: 'meme' },
      { ...fakeAsset('med_song', 7), kind: 'audio', role: 'music' },
    ])
    p = applyEditList(p, [{ op: 'setCaptions', enabled: true }]).project
    let applied = 0
    for (let step = 0; step < 300; step++) {
      const clips = p.tracks.flatMap((t) => t.clips)
      const clipId = clips.length ? pick(clips).id : 'none'
      const ops: EditOp[] = [
        { op: 'cutSource', mediaId: 'med_a', sourceStart: num(30), sourceEnd: num(30) + 0.5 },
        { op: 'cutTimeline', start: num(30), end: num(30) + 1, ripple: rand() > 0.5 },
        { op: 'splitClip', clipId, at: num(40) },
        { op: 'deleteClip', clipId, ripple: rand() > 0.5 },
        { op: 'moveClip', clipId, start: num(30) },
        { op: 'trimClip', clipId, duration: num(5) + 0.1 },
        { op: 'setClipProps', clipId, speed: pick([0.5, 1, 2]) },
        {
          op: 'insertMedia',
          mediaId: 'med_meme',
          start: num(30),
          sourceIn: num(2),
          duration: num(2) + 0.1,
          placement: pick(['overlay', 'main', 'audio'] as const),
          muteOriginal: false,
        },
        { op: 'addMusic', mediaId: 'med_song', start: num(10), volume: 0.2, duckUnderSpeech: true },
        { op: 'addText', text: 'hey', start: num(30), duration: num(3) + 0.2, role: 'text' },
        { op: 'setCaptions', enabled: rand() > 0.2, mode: pick(['word', 'phrase'] as const) },
        {
          op: 'setKeyframes',
          clipId,
          keyframes: {
            scale: (
              [
                { t: 0, value: 1, easing: 'easeOut' },
                { t: num(1), value: 1.3, easing: 'linear' },
              ] satisfies Keyframe[]
            ).filter((k, i, all) => i === 0 || k.t > all[0]!.t),
            x: [{ t: num(0.5), value: 0.4, easing: 'easeInOut' }],
          },
        },
      ]
      const op = pick(ops)
      const r = applyEditList(p, [op])
      if (r.changed) applied++
      p = r.project
      const problems = projectProblems(p)
      if (problems.length) throw new Error(`step ${step} ${JSON.stringify(op)}: ${problems.join('; ')}`)
    }
    expect(applied).toBeGreaterThan(100) // most steps really changed something
  })
})
