import { describe, expect, it } from 'vitest'
import { fakeAsset } from '@shared/engine/testing'
import type { MediaAsset } from '@shared/schema'
import { PLAY_DRIFT, VideoFrameSource } from './videoFrameSource'
import { FakeImg, FakeMedia } from './testing'

function setup(urlReady = true) {
  const videos: FakeMedia[] = []
  let ready = 0
  const src = new VideoFrameSource(
    (a: MediaAsset) => (urlReady ? `media://local/${a.proxyPath ?? a.path}` : undefined),
    () => ready++,
    {
      createVideo: () => {
        const v = new FakeMedia()
        videos.push(v)
        return v
      },
      createImage: () => new FakeImg(),
    },
  )
  src.setAssets([
    { ...fakeAsset('med_a'), proxyPath: '/cache/a-720.mp4' },
    { ...fakeAsset('med_b'), kind: 'image', duration: 0 },
    { ...fakeAsset('med_s'), kind: 'audio' },
  ])
  return { src, videos, ready: () => ready }
}

describe('VideoFrameSource', () => {
  it('seeks a muted proxy element to the exact frame when paused', () => {
    const { src, videos } = setup()
    src.sync([{ mediaId: 'med_a', sourceTime: 3, rate: 1 }], false)
    expect(videos).toHaveLength(1)
    expect(videos[0]).toMatchObject({
      src: 'media://local//cache/a-720.mp4',
      muted: true,
      currentTime: 3,
      paused: true,
    })
    expect(src.frame('med_a', 3)).toBe(videos[0])
  })

  it('uses two elements when one file shows at two times (transition between cuts)', () => {
    const { src, videos } = setup()
    src.sync(
      [
        { mediaId: 'med_a', sourceTime: 5, rate: 1 },
        { mediaId: 'med_a', sourceTime: 20, rate: 1 },
      ],
      false,
    )
    expect(videos.map((v) => v.currentTime)).toEqual([5, 20])
    expect(src.frame('med_a', 20)).toBe(videos[1])
    expect(src.frame('med_a', 5)).toBe(videos[0])
  })

  it('plays at clip speed and only re-seeks on drift', () => {
    const { src, videos } = setup()
    src.sync([{ mediaId: 'med_a', sourceTime: 1, rate: 2 }], true)
    const v = videos[0]!
    expect(v).toMatchObject({ paused: false, playbackRate: 2 })
    v.advance(1.5)
    src.sync([{ mediaId: 'med_a', sourceTime: 1.5 + PLAY_DRIFT / 2, rate: 2 }], true)
    expect(v.seeks).toEqual([1])
    src.sync([{ mediaId: 'med_a', sourceTime: 2.4, rate: 2 }], true)
    expect(v.seeks).toEqual([1, 2.4])
  })

  it('jumps far away (a cut) on a fresh element, keeping the old one warm, up to three per file', () => {
    const { src, videos } = setup()
    for (const t of [1, 10, 20, 2]) src.sync([{ mediaId: 'med_a', sourceTime: t, rate: 1 }], true)
    expect(videos.map((v) => v.currentTime)).toEqual([2, 10, 20])
  })

  it('pauses elements nobody asked for', () => {
    const { src, videos } = setup()
    src.sync([{ mediaId: 'med_a', sourceTime: 1, rate: 1 }], true)
    src.sync([], true)
    expect(videos[0]!.paused).toBe(true)
  })

  it('returns nothing until a frame is decoded, then reports ready', () => {
    const { src, videos, ready } = setup()
    src.sync([{ mediaId: 'med_a', sourceTime: 1, rate: 1 }], false)
    videos[0]!.readyState = 1
    expect(src.frame('med_a', 1)).toBeNull()
    videos[0]!.emit('seeked')
    expect(ready()).toBe(1)
  })

  it('serves stills from an image element and ignores audio assets', () => {
    const { src, videos } = setup()
    src.sync(
      [
        { mediaId: 'med_b', sourceTime: 0, rate: 1 },
        { mediaId: 'med_s', sourceTime: 0, rate: 1 },
      ],
      false,
    )
    expect(src.frame('med_b', 0)).toBeInstanceOf(FakeImg)
    expect(src.frame('med_s', 0)).toBeNull()
    expect(videos).toHaveLength(0)
  })

  it('waits for the URL before making an element', () => {
    const { src, videos } = setup(false)
    src.sync([{ mediaId: 'med_a', sourceTime: 1, rate: 1 }], false)
    expect(videos).toHaveLength(0)
    expect(src.frame('med_a', 1)).toBeNull()
  })

  it('prepare resolves once seeks finish', async () => {
    const { src, videos } = setup()
    const p = src.prepare([{ mediaId: 'med_a', sourceTime: 4 }])
    videos[0]!.emit('seeked')
    await expect(p).resolves.toBeUndefined()
  })

  it('releases elements for removed assets', () => {
    const { src, videos } = setup()
    src.sync([{ mediaId: 'med_a', sourceTime: 1, rate: 1 }], false)
    src.setAssets([])
    expect(videos[0]!.src).toBe('')
    expect(src.frame('med_a', 1)).toBeNull()
  })
})
