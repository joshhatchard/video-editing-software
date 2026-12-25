import { describe, expect, it } from 'vitest'
import { fakeAsset, fakeMediaClip, fakeProject } from '@shared/engine/testing'
import type { Project } from '@shared/schema'
import {
  atempoChain,
  buildAudioFilter,
  DEFAULT_DUCKING,
  defaultMixOptions,
  EDGE_FADE,
  num,
  planAudio,
} from './audioMix'

/** Main footage 0–10 s, music bed 0–12 s on the Music track, a meme with audio at 4 s on Cutaways. */
function reel(): Project {
  const p = fakeProject()
  p.tracks[0]!.clips = [fakeMediaClip({ id: 'c_main', start: 0, duration: 10, sourceIn: 2 })]
  p.media.push({ ...fakeAsset('med_music', 60), kind: 'audio', role: 'music', path: '/m/music.wav' })
  p.media.push({ ...fakeAsset('med_meme', 3), role: 'meme', path: '/m/meme.mp4' })
  p.tracks[4]!.clips = [
    fakeMediaClip({ id: 'c_music', mediaId: 'med_music', start: 0, duration: 12, sourceIn: 0, volume: 0.5 }),
  ]
  p.tracks[1]!.clips = [
    fakeMediaClip({ id: 'c_meme', mediaId: 'med_meme', start: 4, duration: 2, sourceIn: 0 }),
  ]
  return p
}

describe('planAudio', () => {
  it('puts main footage on speech, music on music, memes on other', () => {
    const plan = planAudio(reel())
    const byId = Object.fromEntries(plan.segments.map((s) => [s.clipId, s]))
    expect(byId.c_main?.bus).toBe('speech')
    expect(byId.c_music?.bus).toBe('music')
    expect(byId.c_meme?.bus).toBe('other')
    expect(plan.duration).toBe(12)
    // Tracks are walked bottom to top: Footage, Cutaways, …, Music.
    expect(plan.inputs).toEqual(['/tmp/med_a.mp4', '/m/meme.mp4', '/m/music.wav'])
  })

  it('treats voiceover and ducking clips as speech', () => {
    const p = reel()
    p.media.push({ ...fakeAsset('med_vo', 5), kind: 'audio', role: 'voiceover', path: '/m/vo.wav' })
    p.tracks[3]!.clips = [
      fakeMediaClip({ id: 'c_vo', mediaId: 'med_vo', start: 1, duration: 3, sourceIn: 0 }),
    ]
    const meme = p.tracks[1]!.clips[0]
    if (meme?.type === 'media') meme.ducking = true
    const buses = Object.fromEntries(planAudio(p).segments.map((s) => [s.clipId, s.bus]))
    expect(buses.c_vo).toBe('speech')
    expect(buses.c_meme).toBe('speech')
  })

  it('skips muted tracks, silent clips, images and assets without audio', () => {
    const p = reel()
    p.tracks[4]!.muted = true
    p.media.push({ ...fakeAsset('med_img', 0), kind: 'image', hasAudio: false, path: '/m/a.png' })
    p.tracks[1]!.clips.push(
      fakeMediaClip({ id: 'c_img', mediaId: 'med_img', start: 7, duration: 1, sourceIn: 0 }),
    )
    const main = p.tracks[0]!.clips[0]
    if (main?.type === 'media') main.volume = 0
    const ids = planAudio(p).segments.map((s) => s.clipId)
    expect(ids).toEqual(['c_meme'])
  })

  it('multiplies clip and track volume and enforces a click-free edge fade', () => {
    const p = reel()
    p.tracks[4]!.volume = 0.8
    const music = planAudio(p).segments.find((s) => s.clipId === 'c_music')!
    expect(music.gain).toBeCloseTo(0.4)
    expect(music.fadeIn).toBe(EDGE_FADE)
    expect(music.fadeOut).toBe(EDGE_FADE)
  })

  it('clamps a clip to the end of its source file', () => {
    const p = reel()
    p.tracks[1]!.clips = [
      fakeMediaClip({ id: 'c_meme', mediaId: 'med_meme', start: 4, duration: 2, sourceIn: 2, speed: 1 }),
    ]
    const meme = planAudio(p).segments.find((s) => s.clipId === 'c_meme')!
    expect(meme.duration).toBeCloseTo(1) // only 1 s of the 3 s file left after sourceIn 2
  })

  it('reuses one input for several clips of the same file', () => {
    const p = fakeProject()
    p.tracks[0]!.clips = [
      fakeMediaClip({ id: 'a', start: 0, duration: 2, sourceIn: 0 }),
      fakeMediaClip({ id: 'b', start: 2, duration: 2, sourceIn: 10 }),
    ]
    const plan = planAudio(p)
    expect(plan.inputs).toHaveLength(1)
    expect(plan.segments.map((s) => s.input)).toEqual([0, 0])
  })
})

describe('atempoChain', () => {
  it('is empty at normal speed and chains below 0.5', () => {
    expect(atempoChain(1)).toEqual([])
    expect(atempoChain(2)).toEqual(['atempo=2'])
    expect(atempoChain(0.25)).toEqual(['atempo=0.5', 'atempo=0.5'])
  })
})

describe('buildAudioFilter', () => {
  const opts = (p: Project) => defaultMixOptions(p)

  it('ducks music under speech with the speech bus as sidechain key', () => {
    const p = reel()
    const { filter, out } = buildAudioFilter(planAudio(p), opts(p))
    expect(out).toBe('[aout]')
    expect(filter).toContain('[speech]asplit=2[speech_mix][speech_key_raw];[speech_key_raw]apad[speech_key]')
    expect(filter).toContain(
      `[music]apad=whole_dur=13[music_padded];[music_padded][speech_key]sidechaincompress=threshold=${num(DEFAULT_DUCKING.threshold)}:ratio=8`,
    )
    expect(filter).toContain('[speech_mix][music_ducked][other]amix=inputs=3:normalize=0')
    expect(filter).toContain('loudnorm=I=-14:TP=-1.5:LRA=11')
    expect(filter).toMatch(/apad=whole_dur=12,atrim=end=12\[aout\]$/)
  })

  it('trims each clip from its source range, delays it to its start and applies gain', () => {
    const p = reel()
    const { filter } = buildAudioFilter(planAudio(p), opts(p))
    expect(filter).toContain('[0:a]atrim=start=2:end=12,asetpts=PTS-STARTPTS')
    expect(filter).toContain('[1:a]atrim=start=0:end=2,asetpts=PTS-STARTPTS')
    expect(filter).toContain('adelay=delays=4000:all=1[s1]')
    expect(filter).toContain('volume=0.5')
  })

  it('does not duck when there is no speech, or when ducking is off', () => {
    const p = reel()
    p.tracks[0]!.clips = []
    p.tracks[4]!.clips[0]!.duration = 12
    let f = buildAudioFilter(planAudio(p), opts(p)).filter
    expect(f).not.toContain('sidechaincompress')

    const q = reel()
    f = buildAudioFilter(planAudio(q), { ...opts(q), ducking: { ...DEFAULT_DUCKING, enabled: false } }).filter
    expect(f).not.toContain('sidechaincompress')
    expect(f).toContain('[speech][music][other]amix=inputs=3')
  })

  it('splits an input used by several clips', () => {
    const p = fakeProject()
    p.tracks[0]!.clips = [
      fakeMediaClip({ id: 'a', start: 0, duration: 2, sourceIn: 0 }),
      fakeMediaClip({ id: 'b', start: 2, duration: 2, sourceIn: 10, speed: 2 }),
    ]
    const { filter } = buildAudioFilter(planAudio(p), opts(p))
    expect(filter).toContain('[0:a]asplit=2[in0_0][in0_1]')
    expect(filter).toContain('[in0_0]atrim=start=0:end=2')
    expect(filter).toContain('[in0_1]atrim=start=10:end=14,asetpts=PTS-STARTPTS,atempo=2')
    expect(filter).toContain('[s0][s1]amix=inputs=2:normalize=0:dropout_transition=0[speech]')
  })

  it('makes silence of the right length when nothing is audible', () => {
    const p = fakeProject()
    const asset = p.media[0]!
    asset.hasAudio = false
    const { filter } = buildAudioFilter(planAudio(p), opts(p))
    expect(filter).toBe('anullsrc=r=48000:cl=stereo,atrim=end=30[aout]')
  })

  it('can skip loudness normalisation', () => {
    const p = reel()
    const { filter } = buildAudioFilter(planAudio(p), { ...opts(p), loudnessLufs: null })
    expect(filter).not.toContain('loudnorm')
  })
})
