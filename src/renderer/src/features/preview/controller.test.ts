import { describe, expect, it } from 'vitest'
import { fakeMediaClip, fakeProject } from '@shared/engine/testing'
import { FakeContext } from '../../compositor/testing/fakeCanvas'
import { PreviewController, previewSize } from './controller'
import { VideoFrameSource } from './videoFrameSource'
import { AudioMixer } from './audioMixer'
import { FakeImg, FakeMedia } from './testing'

function setup() {
  let now = 0
  let queued: (() => void) | null = null
  const ctx = new FakeContext(720, 1280)
  const videos: FakeMedia[] = []
  const audio: FakeMedia[] = []
  const times: number[] = []
  const ends: number[] = []
  const urlFor = () => 'media://x'
  const c = new PreviewController({
    getContext: () => ctx.asContext,
    urlFor,
    onTime: (t) => times.push(t),
    onEnd: (t) => ends.push(t),
    frames: new VideoFrameSource(urlFor, undefined, {
      createVideo: () => {
        const v = new FakeMedia()
        videos.push(v)
        return v
      },
      createImage: () => new FakeImg(),
    }),
    mixer: new AudioMixer(urlFor, () => {
      const a = new FakeMedia()
      audio.push(a)
      return a
    }),
    clockDeps: {
      now: () => now,
      requestFrame: (cb) => {
        queued = cb
        return 1
      },
      cancelFrame: () => {
        queued = null
      },
    },
  })
  const p = fakeProject()
  p.tracks[0]!.clips = [fakeMediaClip({ id: 'a', start: 0, duration: 2, sourceIn: 10 })]
  c.setProject(p)
  const frame = (ms: number) => {
    now += ms
    const cb = queued
    queued = null
    cb?.()
  }
  return { c, ctx, videos, audio, times, ends, frame, project: p }
}

describe('PreviewController', () => {
  it('renders the paused frame at the playhead without audio', () => {
    const { c, ctx, videos, audio } = setup()
    c.seek(1)
    expect(videos.at(-1)!.currentTime).toBe(11)
    expect(ctx.calls('drawImage').length).toBeGreaterThan(0)
    expect(audio).toHaveLength(0)
  })

  it('plays in real time, pushes the playhead out, plays audio, and stops at the end', () => {
    const { c, videos, audio, times, ends, frame } = setup()
    expect(c.play()).toBe(true)
    frame(500)
    expect(times).toEqual([0.5])
    expect(videos[0]!.paused).toBe(false)
    expect(audio[0]).toMatchObject({ paused: false, currentTime: 10.5 })
    frame(2000)
    expect(ends).toEqual([2])
    expect(c.playing).toBe(false)
    expect(audio[0]!.paused).toBe(true)
  })

  it('restarts from the top when played at the end', () => {
    const { c, frame, times } = setup()
    c.seek(2)
    c.play()
    frame(100)
    expect(times[0]).toBeCloseTo(0.1)
  })

  it('pause keeps the playhead where playback got to', () => {
    const { c, frame } = setup()
    c.play()
    frame(700)
    c.pause()
    expect(c.time).toBeCloseTo(0.7)
    expect(c.playing).toBe(false)
  })

  it('does nothing for an empty project', () => {
    const { c, project } = setup()
    c.setProject({ ...project, tracks: project.tracks.map((t) => ({ ...t, clips: [] })) })
    expect(c.play()).toBe(false)
  })

  it('renders the preview at up to 1280 px on the long side', () => {
    expect(previewSize(fakeProject())).toEqual({ width: 720, height: 1280 })
  })
})
