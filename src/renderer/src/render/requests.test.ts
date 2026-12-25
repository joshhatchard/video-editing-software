import { describe, expect, it } from 'vitest'
import { fakeAsset, fakeMediaClip, fakeProject } from '@shared/engine/testing'
import type { Project } from '@shared/schema'
import { frameRequests } from './requests'

function cutsWithTransition(): Project {
  const p = fakeProject()
  p.tracks[0]!.clips = [
    fakeMediaClip({ id: 'a', start: 0, duration: 2, sourceIn: 5 }),
    fakeMediaClip({ id: 'b', start: 2, duration: 2, sourceIn: 20, speed: 2 }),
  ]
  p.transitions = [
    {
      id: 'tr',
      type: 'fade',
      trackId: p.tracks[0]!.id,
      fromClipId: 'a',
      toClipId: 'b',
      duration: 0.5,
      params: {},
    },
  ]
  return p
}

describe('frameRequests', () => {
  it('asks for the source time of each visible clip', () => {
    expect(frameRequests(cutsWithTransition(), 1)).toEqual([{ mediaId: 'med_a', sourceTime: 6 }])
    expect(frameRequests(cutsWithTransition(), 3)).toEqual([{ mediaId: 'med_a', sourceTime: 22 }])
  })

  it('asks for both clips inside a transition window, each from its own source position', () => {
    // Transition is centred on the cut at 2 s and lasts 0.5 s: 1.75–2.25.
    expect(frameRequests(cutsWithTransition(), 1.9)).toEqual([
      { mediaId: 'med_a', sourceTime: 6.9 },
      { mediaId: 'med_a', sourceTime: 19.8 },
    ])
    expect(frameRequests(cutsWithTransition(), 2.4)).toEqual([{ mediaId: 'med_a', sourceTime: 20.8 }])
  })

  it('skips hidden tracks, audio tracks and audio assets; images always ask for time 0', () => {
    const p = fakeProject()
    p.media.push({ ...fakeAsset('med_img', 0), kind: 'image', hasAudio: false })
    p.media.push({ ...fakeAsset('med_mus', 60), kind: 'audio', role: 'music' })
    p.tracks[1]!.clips = [fakeMediaClip({ id: 'i', mediaId: 'med_img', start: 0, duration: 5, sourceIn: 0 })]
    p.tracks[4]!.clips = [fakeMediaClip({ id: 'm', mediaId: 'med_mus', start: 0, duration: 5, sourceIn: 0 })]
    expect(frameRequests(p, 1)).toEqual([
      { mediaId: 'med_a', sourceTime: 1 },
      { mediaId: 'med_img', sourceTime: 0 },
    ])
    p.tracks[0]!.hidden = true
    expect(frameRequests(p, 1)).toEqual([{ mediaId: 'med_img', sourceTime: 0 }])
  })

  it('clamps to the end of the source file', () => {
    const p = fakeProject() // 30 s asset
    p.tracks[0]!.clips = [fakeMediaClip({ id: 'a', start: 0, duration: 10, sourceIn: 25 })]
    expect(frameRequests(p, 9)[0]!.sourceTime).toBeCloseTo(29.999)
  })
})
