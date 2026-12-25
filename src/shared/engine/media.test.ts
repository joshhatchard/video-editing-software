import { describe, expect, it } from 'vitest'
import type { MediaAsset, Project } from '../schema'
import { applyEditList } from './applyEditList'
import { projectProblems } from './invariants'
import { addMediaAssets, resolveVoiceover } from './media'
import { fakeAsset, fakeMediaClip, fakeProject } from './testing'
import { projectDuration } from './timeline'

const asset = (over: Partial<MediaAsset> & Pick<MediaAsset, 'id'>): MediaAsset => ({
  ...fakeAsset(over.id, over.duration ?? 4),
  ...over,
})
const meme = asset({ id: 'med_meme', role: 'meme', duration: 4, libraryItemId: 'lib_cat' })
const song = asset({
  id: 'med_song',
  kind: 'audio',
  role: 'music',
  duration: 12,
  width: undefined,
  height: undefined,
})
const voice = asset({ id: 'med_vo', kind: 'audio', role: 'voiceover', duration: 2.5 })
const still = asset({ id: 'med_pic', kind: 'image', role: 'meme', duration: 0, hasAudio: false })

function project(): Project {
  return addMediaAssets(fakeProject(), [meme, song, voice, still])
}
const track = (p: Project, name: string) => p.tracks.find((t) => t.name === name)!
const ok = (p: Project, ops: Parameters<typeof applyEditList>[1]) => {
  const r = applyEditList(p, ops)
  expect(r.results.filter((x) => !x.ok)).toEqual([])
  expect(projectProblems(r.project)).toEqual([])
  return r.project
}

describe('insertMedia', () => {
  it('puts a meme on the cutaways track over the footage by default', () => {
    const p = ok(project(), [
      {
        op: 'insertMedia',
        mediaId: 'med_meme',
        start: 3,
        sourceIn: 0,
        duration: 1.5,
        placement: 'overlay',
        muteOriginal: false,
      },
    ])
    const clip = track(p, 'Cutaways').clips[0]!
    expect(clip).toMatchObject({ type: 'media', mediaId: 'med_meme', start: 3, duration: 1.5, volume: 1 })
    expect(p.tracks[0]!.clips).toHaveLength(1) // footage untouched
    expect(projectDuration(p)).toBe(30)
  })

  it('finds the asset by library item id', () => {
    const p = ok(project(), [
      {
        op: 'insertMedia',
        libraryItemId: 'lib_cat',
        start: 0,
        sourceIn: 0,
        placement: 'overlay',
        muteOriginal: false,
      },
    ])
    expect(track(p, 'Cutaways').clips[0]).toMatchObject({ mediaId: 'med_meme', duration: 4 })
  })

  it('caps the duration at what is left of the file', () => {
    const p = ok(project(), [
      {
        op: 'insertMedia',
        mediaId: 'med_meme',
        start: 0,
        sourceIn: 3,
        duration: 9,
        placement: 'overlay',
        muteOriginal: false,
      },
    ])
    expect(track(p, 'Cutaways').clips[0]).toMatchObject({ sourceIn: 3, duration: 1 })
  })

  it('opens a second cutaway track when the first is busy, kept under the text track', () => {
    const p = ok(project(), [
      { op: 'addText', text: 'hi', start: 0, duration: 30, role: 'headline' },
      {
        op: 'insertMedia',
        mediaId: 'med_meme',
        start: 2,
        sourceIn: 0,
        duration: 2,
        placement: 'overlay',
        muteOriginal: false,
      },
      {
        op: 'insertMedia',
        mediaId: 'med_meme',
        start: 3,
        sourceIn: 0,
        duration: 2,
        placement: 'overlay',
        muteOriginal: false,
      },
    ])
    const kinds = p.tracks.map((t) => t.kind)
    expect(kinds.filter((k) => k === 'video')).toHaveLength(3)
    expect(kinds.lastIndexOf('video')).toBeLessThan(kinds.indexOf('text'))
  })

  it('muteOriginal silences the inserted clip', () => {
    const p = ok(project(), [
      {
        op: 'insertMedia',
        mediaId: 'med_meme',
        start: 0,
        sourceIn: 0,
        placement: 'overlay',
        muteOriginal: true,
      },
    ])
    expect(track(p, 'Cutaways').clips[0]).toMatchObject({ volume: 0 })
  })

  it('shows stills for a default time', () => {
    const p = ok(project(), [
      {
        op: 'insertMedia',
        mediaId: 'med_pic',
        start: 1,
        sourceIn: 5,
        placement: 'overlay',
        muteOriginal: false,
      },
    ])
    expect(track(p, 'Cutaways').clips[0]).toMatchObject({ sourceIn: 0, duration: 2 })
  })

  it('sends audio files to an audio track whatever the placement says', () => {
    const p = ok(project(), [
      {
        op: 'insertMedia',
        mediaId: 'med_vo',
        start: 4,
        sourceIn: 0,
        placement: 'overlay',
        muteOriginal: false,
      },
    ])
    expect(track(p, 'Voiceover').clips[0]).toMatchObject({ mediaId: 'med_vo', start: 4, ducking: true })
  })

  it('main placement splits the footage and ripples every track', () => {
    let p = project()
    p = ok(p, [
      { op: 'addText', text: 'headline', start: 0, duration: 30, role: 'headline' },
      {
        op: 'insertMedia',
        mediaId: 'med_meme',
        start: 20,
        sourceIn: 0,
        duration: 1,
        placement: 'overlay',
        muteOriginal: false,
      },
      { op: 'addMusic', mediaId: 'med_song', start: 0, duration: 10, volume: 0.25, duckUnderSpeech: false },
    ])
    p = ok(p, [
      {
        op: 'insertMedia',
        mediaId: 'med_meme',
        start: 10,
        sourceIn: 0,
        duration: 2,
        placement: 'main',
        muteOriginal: false,
      },
    ])
    const main = p.tracks[0]!.clips
    expect(main.map((c) => [c.start, c.duration])).toEqual([
      [0, 10],
      [10, 2],
      [12, 20],
    ])
    expect(main[2]).toMatchObject({ sourceIn: 10, mediaId: 'med_a' })
    expect(track(p, 'Cutaways').clips[0]!.start).toBe(22) // later cutaway moved
    expect(p.tracks.find((t) => t.kind === 'text')!.clips[0]!.duration).toBe(32) // headline grows
    expect(projectDuration(p)).toBe(32)
  })

  it('refuses a picture on an audio track and unknown media', () => {
    const r = applyEditList(project(), [
      {
        op: 'insertMedia',
        mediaId: 'med_pic',
        start: 0,
        sourceIn: 0,
        placement: 'audio',
        muteOriginal: false,
      },
      {
        op: 'insertMedia',
        mediaId: 'med_nope',
        start: 0,
        sourceIn: 0,
        placement: 'overlay',
        muteOriginal: false,
      },
      {
        op: 'insertMedia',
        libraryItemId: 'lib_nope',
        start: 0,
        sourceIn: 0,
        placement: 'overlay',
        muteOriginal: false,
      },
      {
        op: 'insertMedia',
        mediaId: 'med_meme',
        start: 0,
        sourceIn: 9,
        placement: 'overlay',
        muteOriginal: false,
      },
    ])
    expect(r.results.map((x) => x.ok)).toEqual([false, false, false, false])
    expect(r.changed).toBe(false)
  })
})

describe('addMusic', () => {
  it('loops a short track to the end of the picture and fades out', () => {
    const p = ok(project(), [
      { op: 'addMusic', mediaId: 'med_song', start: 0, volume: 0.3, duckUnderSpeech: true },
    ])
    const music = track(p, 'Music').clips
    expect(music.map((c) => [c.start, c.duration])).toEqual([
      [0, 12],
      [12, 12],
      [24, 6],
    ])
    expect(music.every((c) => c.type === 'media' && c.volume === 0.3 && c.sourceIn === 0)).toBe(true)
    expect(music[2]).toMatchObject({ fadeOut: 1.5 })
    expect(p.tracks[0]!.clips[0]).toMatchObject({ ducking: true })
  })

  it('respects start, duration and duck off', () => {
    const p = ok(project(), [
      { op: 'addMusic', mediaId: 'med_song', start: 5, duration: 8, volume: 0.25, duckUnderSpeech: false },
    ])
    expect(track(p, 'Music').clips).toHaveLength(1)
    expect(track(p, 'Music').clips[0]).toMatchObject({ start: 5, duration: 8 })
    expect(p.tracks[0]!.clips[0]).toMatchObject({ ducking: false })
  })

  it('a second song goes on its own track', () => {
    const p = ok(project(), [
      { op: 'addMusic', mediaId: 'med_song', start: 0, volume: 0.25, duckUnderSpeech: true },
      { op: 'addMusic', mediaId: 'med_vo', start: 0, duration: 3, volume: 0.25, duckUnderSpeech: true },
    ])
    expect(p.tracks.filter((t) => t.kind === 'audio')).toHaveLength(3)
  })

  it('refuses pictures and an empty timeline', () => {
    const bare = fakeProject()
    bare.tracks[0]!.clips = []
    const empty = addMediaAssets(bare, [song, still])
    const r = applyEditList(empty, [
      { op: 'addMusic', mediaId: 'med_song', start: 0, volume: 0.25, duckUnderSpeech: true },
      { op: 'addMusic', mediaId: 'med_pic', start: 0, duration: 3, volume: 0.25, duckUnderSpeech: true },
    ])
    expect(r.results.map((x) => x.ok)).toEqual([false, false])
  })
})

describe('voiceover', () => {
  it('needs resolving before it can apply', () => {
    const r = applyEditList(project(), [{ op: 'addVoiceover', text: 'hello there', start: 1 }])
    expect(r.results[0]).toMatchObject({ ok: false })
    expect(r.results[0]!.error).toMatch(/resolveVoiceover/)
  })

  it('resolveVoiceover places the speech on the voiceover track with ducking', () => {
    const op = resolveVoiceover(
      { op: 'addVoiceover', text: 'hello there', start: 1, reason: 'intro' },
      'med_vo',
    )
    expect(op).toMatchObject({ op: 'insertMedia', placement: 'audio', reason: 'intro' })
    const p = ok(project(), [op])
    expect(track(p, 'Voiceover').clips[0]).toMatchObject({ start: 1, duration: 2.5, ducking: true })
  })

  it('addMediaAssets adds and replaces by id without touching the input', () => {
    const base = fakeProject()
    const next = addMediaAssets(base, [voice, { ...fakeAsset(), name: 'renamed.mp4' }])
    expect(next.media.map((m) => m.id)).toEqual(['med_a', 'med_vo'])
    expect(next.media[0]!.name).toBe('renamed.mp4')
    expect(base.media).toHaveLength(1)
    expect(addMediaAssets(base, [])).toBe(base)
  })
})

describe('cuts follow on other tracks', () => {
  it('cutSource shortens a headline and music spanning the cut and drops a cutaway inside it', () => {
    let p = ok(project(), [
      { op: 'addText', text: 'headline', start: 0, duration: 30, role: 'headline' },
      { op: 'addMusic', mediaId: 'med_song', start: 0, volume: 0.25, duckUnderSpeech: false },
      {
        op: 'insertMedia',
        mediaId: 'med_meme',
        start: 6,
        sourceIn: 0,
        duration: 1,
        placement: 'overlay',
        muteOriginal: false,
      },
      {
        op: 'insertMedia',
        mediaId: 'med_meme',
        start: 9,
        sourceIn: 0,
        duration: 2,
        placement: 'overlay',
        muteOriginal: false,
      },
    ])
    p = ok(p, [{ op: 'cutSource', mediaId: 'med_a', sourceStart: 5, sourceEnd: 10 }])
    expect(p.tracks.find((t) => t.kind === 'text')!.clips[0]).toMatchObject({ start: 0, duration: 25 })
    const cut = track(p, 'Cutaways').clips
    expect(cut).toHaveLength(1) // the 6–7 s meme sat on removed footage
    expect(cut[0]).toMatchObject({ start: 5, duration: 1, sourceIn: 0 }) // 9–11 keeps its start, loses 1 s
    const music = track(p, 'Music').clips
    expect(music.reduce((s, c) => s + c.duration, 0)).toBeCloseTo(25)
  })
})

describe('extra footage clips on the main track', () => {
  it('main insert at a clip boundary does not split', () => {
    const p = fakeProject()
    p.tracks[0]!.clips = [
      fakeMediaClip({ id: 'c1', start: 0, duration: 5 }),
      fakeMediaClip({ id: 'c2', start: 5, duration: 5 }),
    ]
    const next = ok(addMediaAssets(p, [meme]), [
      {
        op: 'insertMedia',
        mediaId: 'med_meme',
        start: 5,
        sourceIn: 0,
        duration: 1,
        placement: 'main',
        muteOriginal: false,
      },
    ])
    expect(next.tracks[0]!.clips.map((c) => (c.id.startsWith('clip_') ? 'new' : c.id))).toEqual([
      'c1',
      'new',
      'c2',
    ])
  })
})
