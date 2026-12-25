import { describe, expect, it } from 'vitest'
import { fakeAsset, fakeMediaClip, fakeProject } from '@shared/engine/testing'
import { AudioMixer } from './audioMixer'
import { DUCK_GAIN, audibleVoices, fadeGain } from './audioPlan'
import { FakeMedia } from './testing'

function project() {
  const p = fakeProject() // clip_main 0–30 s on the main track
  p.media.push({ ...fakeAsset('med_song', 120), kind: 'audio' })
  p.media.push({ ...fakeAsset('med_vo', 5), kind: 'audio' })
  p.media.push({ ...fakeAsset('med_img'), kind: 'image', hasAudio: false, duration: 0 })
  const music = p.tracks[4]!
  music.volume = 0.5
  music.clips.push(
    fakeMediaClip({ id: 'song', mediaId: 'med_song', start: 0, duration: 30, sourceIn: 10, volume: 0.4 }),
  )
  p.tracks[3]!.clips.push(
    fakeMediaClip({ id: 'vo', mediaId: 'med_vo', start: 10, duration: 4, sourceIn: 0, ducking: true }),
  )
  p.tracks[1]!.clips.push(
    fakeMediaClip({ id: 'pic', mediaId: 'med_img', start: 0, duration: 3, sourceIn: 0 }),
  )
  return p
}

describe('fadeGain', () => {
  it('ramps in and out linearly', () => {
    expect(fadeGain(0.5, 10, 1, 0)).toBe(0.5)
    expect(fadeGain(9.75, 10, 0, 1)).toBeCloseTo(0.25)
    expect(fadeGain(5, 10, 0, 0)).toBe(1)
  })
})

describe('audibleVoices', () => {
  it('lists footage and music with clip × track volume, skipping stills', () => {
    const v = audibleVoices(project(), 2)
    expect(v.map((x) => x.clipId)).toEqual(['clip_main', 'song'])
    expect(v[1]).toMatchObject({ mediaId: 'med_song', sourceTime: 12, rate: 1 })
    expect(v[1]!.gain).toBeCloseTo(0.2)
  })

  it('ducks everything else under a ducking voiceover', () => {
    const v = audibleVoices(project(), 11)
    const by = Object.fromEntries(v.map((x) => [x.clipId, x.gain]))
    expect(by.vo).toBe(1)
    expect(by.song).toBeCloseTo(0.2 * DUCK_GAIN)
    expect(by.clip_main).toBeCloseTo(DUCK_GAIN)
  })

  it('skips muted tracks and assets without sound', () => {
    const p = project()
    p.tracks[4]!.muted = true
    p.media[0]!.hasAudio = false
    expect(audibleVoices(p, 2)).toEqual([])
  })
})

describe('AudioMixer', () => {
  const setup = () => {
    const made: FakeMedia[] = []
    const mixer = new AudioMixer(
      (a) => `media://local/${a.id}`,
      () => {
        const m = new FakeMedia()
        made.push(m)
        return m
      },
    )
    mixer.setAssets(project().media)
    return { mixer, made }
  }
  const voice = { clipId: 'song', mediaId: 'med_song', sourceTime: 12, rate: 1, gain: 1.6 }

  it('starts a voice at the right source time with clamped volume', () => {
    const { mixer, made } = setup()
    mixer.sync([voice], true)
    expect(made).toHaveLength(1)
    expect(made[0]).toMatchObject({
      src: 'media://local/med_song',
      currentTime: 12,
      volume: 1,
      paused: false,
    })
  })

  it('lets a voice run, re-seeking only when it drifts', () => {
    const { mixer, made } = setup()
    mixer.sync([voice], true)
    made[0]!.advance(12.1)
    mixer.sync([{ ...voice, sourceTime: 12.12 }], true)
    expect(made[0]!.seeks).toEqual([12])
    made[0]!.advance(12.2)
    mixer.sync([{ ...voice, sourceTime: 12.6 }], true)
    expect(made[0]!.seeks).toEqual([12, 12.6])
  })

  it('releases voices that end and everything on pause', () => {
    const { mixer, made } = setup()
    mixer.sync([voice, { ...voice, clipId: 'vo', mediaId: 'med_vo' }], true)
    mixer.sync([voice], true)
    expect(mixer.activeCount).toBe(1)
    expect(made[1]!.paused).toBe(true)
    mixer.sync([voice], false)
    expect(mixer.activeCount).toBe(0)
    expect(made[0]!.paused).toBe(true)
  })
})
