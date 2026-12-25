import { describe, expect, it } from 'vitest'
import { activeTransition, frameRequests, mediaSourceTime, resolveLayers, transitionWindow } from './scene'
import { fakeAsset, fakeMediaClip, textClip, twoClipProject } from './testing/helpers'

const withTransition = (duration = 0.4) => {
  const p = twoClipProject()
  p.transitions.push({
    id: 'tr_1',
    type: 'fade',
    trackId: p.tracks[0]!.id,
    fromClipId: 'clip_a',
    toClipId: 'clip_b',
    duration,
    params: {},
  })
  return p
}

describe('transitionWindow', () => {
  it('centres the window on the cut', () => {
    const p = withTransition(0.4)
    const w = transitionWindow(p.tracks[0]!, p.transitions[0]!)
    expect(w).toMatchObject({ start: 4.8, end: 5.2 })
  })

  it('rejects clips on another track, missing clips and big gaps', () => {
    const p = withTransition()
    const tr = p.transitions[0]!
    expect(transitionWindow(p.tracks[1]!, tr)).toBeNull()
    expect(transitionWindow(p.tracks[0]!, { ...tr, toClipId: 'nope' })).toBeNull()
    p.tracks[0]!.clips[1]!.start = 7
    expect(transitionWindow(p.tracks[0]!, tr)).toBeNull()
  })
})

describe('resolveLayers', () => {
  it('returns the clip under the playhead per visual track, bottom to top', () => {
    const p = twoClipProject()
    p.tracks[1]!.clips.push(fakeMediaClip({ id: 'meme', start: 1, duration: 1, mediaId: 'med_m' }))
    p.tracks[2]!.clips.push(textClip({ start: 0, duration: 10 }))
    const layers = resolveLayers(p, 1.5)
    expect(layers.map((l) => (l.kind === 'transition' ? 'tr' : l.clip.id))).toEqual([
      'clip_a',
      'meme',
      'txt_1',
    ])
  })

  it('skips hidden tracks and audio tracks', () => {
    const p = twoClipProject()
    p.tracks[3]!.clips.push(fakeMediaClip({ id: 'vo', start: 0, duration: 3 }))
    p.tracks[0]!.hidden = true
    expect(resolveLayers(p, 1)).toEqual([])
  })

  it('swaps the two clips for one transition layer inside the window', () => {
    const p = withTransition(0.4)
    expect(resolveLayers(p, 4.7)[0]).toMatchObject({ kind: 'media' })
    const l = resolveLayers(p, 5)[0]!
    expect(l.kind).toBe('transition')
    if (l.kind === 'transition') {
      expect(l.progress).toBeCloseTo(0.5)
      expect([l.from.id, l.to.id]).toEqual(['clip_a', 'clip_b'])
    }
    expect(activeTransition(p, p.tracks[0]!, 5.2)).toBeNull()
  })
})

describe('mediaSourceTime', () => {
  it('maps through sourceIn and speed', () => {
    const clip = fakeMediaClip({ id: 'c', start: 2, duration: 4, sourceIn: 10, speed: 2 })
    expect(mediaSourceTime(clip, 3, fakeAsset('med_a', 60))).toBeCloseTo(12)
  })
  it('uses handles past the clip end but stays inside the file', () => {
    const clip = fakeMediaClip({ id: 'c', start: 0, duration: 5, sourceIn: 26 })
    const asset = fakeAsset('med_a', 30)
    expect(mediaSourceTime(clip, 5.2, asset)).toBeCloseTo(29.999, 2)
    expect(mediaSourceTime(fakeMediaClip({ id: 'd', start: 1, duration: 2, sourceIn: 0 }), 0.8, asset)).toBe(
      0,
    )
  })
  it('is always 0 for stills', () => {
    const clip = fakeMediaClip({ id: 'c', start: 0, duration: 5, sourceIn: 3 })
    expect(mediaSourceTime(clip, 2, { ...fakeAsset(), kind: 'image', duration: 0 })).toBe(0)
  })
})

describe('frameRequests', () => {
  it('asks for both sides of a transition and skips audio assets', () => {
    const p = withTransition(0.4)
    p.media.push({ ...fakeAsset('med_song'), kind: 'audio' })
    p.tracks[1]!.clips.push(fakeMediaClip({ id: 'x', start: 0, duration: 10, mediaId: 'med_song' }))
    const reqs = frameRequests(p, 5)
    expect(reqs).toEqual([
      { mediaId: 'med_a', sourceTime: 5, rate: 1 },
      { mediaId: 'med_a', sourceTime: 20, rate: 1 },
    ])
  })
})
