import { describe, expect, it } from 'vitest'
import { applyEditList } from '@shared/engine'
import { fakeMediaClip, fakeProject } from '@shared/engine/testing'
import type { MediaClip, Project, TextClip } from '@shared/schema'
import {
  CAPTION_PRESETS,
  captionOp,
  captionPresetOp,
  captionSettings,
  type CaptionSettings,
  clipPropsOps,
  fullStyle,
  matchingCaptionPreset,
  matchingPreset,
  neighbours,
  newEffect,
  presetPatch,
  mediaFieldOps,
  textAnimationOps,
  transformOps,
  singleSelection,
  TEXT_PRESETS,
  transitionOps,
} from './inspectorLogic'

/** Main track: clip_a 0-10, clip_b 10-20, then a gap, clip_c 25-30. */
function threeClips(): Project {
  const p = fakeProject()
  p.tracks[0]!.clips = [
    fakeMediaClip({ id: 'clip_a', start: 0, duration: 10 }),
    fakeMediaClip({ id: 'clip_b', start: 10, duration: 10 }),
    fakeMediaClip({ id: 'clip_c', start: 25, duration: 5 }),
  ]
  return p
}

describe('selection', () => {
  it('returns the one selected clip', () => {
    const p = threeClips()
    expect(singleSelection(p, ['clip_b'])?.clip.id).toBe('clip_b')
    expect(singleSelection(p, [])).toBeNull()
    expect(singleSelection(p, ['clip_a', 'clip_b'])).toBeNull()
    expect(singleSelection(p, ['clip_gone'])).toBeNull()
  })
  it('finds touching neighbours only', () => {
    const p = threeClips()
    const t = p.tracks[0]!
    expect(neighbours(t, t.clips[1]!)).toEqual({ prev: t.clips[0], next: undefined })
    expect(neighbours(t, t.clips[0]!)).toEqual({ prev: undefined, next: t.clips[1] })
    expect(neighbours(t, t.clips[2]!)).toEqual({ prev: undefined, next: undefined })
  })
})

describe('transitionOps', () => {
  it('adds, replaces and removes through the engine', () => {
    let p = threeClips()
    p = applyEditList(p, transitionOps(p, 'clip_a', 'clip_b', 'flash', 0.3)).project
    expect(p.transitions).toMatchObject([
      { type: 'flash', fromClipId: 'clip_a', toClipId: 'clip_b', duration: 0.3 },
    ])
    p = applyEditList(p, transitionOps(p, 'clip_a', 'clip_b', 'whip', 9)).project
    expect(p.transitions).toMatchObject([{ type: 'whip', duration: 3 }])
    const remove = transitionOps(p, 'clip_a', 'clip_b', null, 0.3)
    expect(remove).toEqual([{ op: 'removeTransition', transitionId: p.transitions[0]!.id }])
    expect(applyEditList(p, remove).project.transitions).toEqual([])
  })
  it('does nothing when clearing a transition that is not there', () => {
    expect(transitionOps(threeClips(), 'clip_a', 'clip_b', null, 0.3)).toEqual([])
  })
})

describe('clipPropsOps', () => {
  const clip = fakeMediaClip({ id: 'clip_a', start: 0, duration: 4 })
  it('sends only what changed', () => {
    expect(clipPropsOps(clip, { volume: 1, speed: 1 })).toEqual([])
    expect(clipPropsOps(clip, { volume: 0.5, speed: 1 })).toEqual([
      { op: 'setClipProps', clipId: 'clip_a', volume: 0.5 },
    ])
  })
  it('keeps values in range and fades inside the clip', () => {
    expect(clipPropsOps(clip, { volume: 9, fadeIn: 5, speed: 0 })).toEqual([
      { op: 'setClipProps', clipId: 'clip_a', volume: 4, fadeIn: 2, speed: 0.5 },
    ])
  })
  it('labels text clips but ignores media-only fields', () => {
    const text = { id: 'clip_t', type: 'text', start: 0, duration: 1 } as TextClip
    expect(clipPropsOps(text, { label: 'hook', volume: 0.2 })).toEqual([
      { op: 'setClipProps', clipId: 'clip_t', label: 'hook' },
    ])
  })
  it('applies cleanly', () => {
    const p = threeClips()
    const r = applyEditList(p, clipPropsOps(p.tracks[0]!.clips[0]!, { speed: 2, volume: 0.3 }))
    expect(r.results.every((x) => x.ok)).toBe(true)
    expect(r.project.tracks[0]!.clips[0]).toMatchObject({ speed: 2, volume: 0.3, duration: 5 })
  })
})

describe('picture, fit, ducking and animation ops', () => {
  const clip = fakeMediaClip({ id: 'clip_a', start: 0, duration: 4 })
  it('sends only the transform fields that changed', () => {
    expect(transformOps(clip, { scale: 1.5, x: 0.5 })).toEqual([
      { op: 'setClipProps', clipId: 'clip_a', transform: { scale: 1.5 } },
    ])
    expect(transformOps(clip, { x: 0.5 })).toEqual([])
  })
  it('sets fit and ducking on media clips only', () => {
    expect(mediaFieldOps(clip, { fit: 'contain', ducking: false })).toEqual([
      { op: 'setClipProps', clipId: 'clip_a', fit: 'contain' },
    ])
    expect(mediaFieldOps(clip, { fit: 'cover' })).toEqual([])
    const text = { id: 'clip_t', type: 'text', animationIn: 'pop', animationOut: 'none' } as TextClip
    expect(mediaFieldOps(text, { fit: 'contain' })).toEqual([])
  })
  it('sets text animation on text clips only', () => {
    const text = { id: 'clip_t', type: 'text', animationIn: 'pop', animationOut: 'none' } as TextClip
    expect(textAnimationOps(text, { animationIn: 'pop', animationOut: 'fade' })).toEqual([
      { op: 'setClipProps', clipId: 'clip_t', animationOut: 'fade' },
    ])
    expect(textAnimationOps(clip, { animationIn: 'fade' })).toEqual([])
  })
  it('the engine applies them as one undo step each', () => {
    let p = threeClips()
    const a = () => p.tracks[0]!.clips[0] as MediaClip
    for (const ops of [
      transformOps(a(), { scale: 1.5, y: 0.3 }),
      mediaFieldOps(a(), { fit: 'contain', ducking: true }),
    ]) {
      const r = applyEditList(p, ops)
      expect(r.results.every((x) => x.ok)).toBe(true)
      p = r.project
    }
    expect(a()).toMatchObject({ fit: 'contain', ducking: true, transform: { scale: 1.5, y: 0.3, x: 0.5 } })
    p = applyEditList(p, [{ op: 'addText', text: 'hi', start: 0, duration: 2, role: 'text' }]).project
    const text = p.tracks.find((t) => t.kind === 'text')!.clips[0] as TextClip
    const r = applyEditList(p, textAnimationOps(text, { animationIn: 'typewriter', animationOut: 'fade' }))
    expect(r.results.every((x) => x.ok)).toBe(true)
    expect(r.project.tracks.find((t) => t.kind === 'text')!.clips[0]).toMatchObject({
      animationIn: 'typewriter',
      animationOut: 'fade',
    })
  })

  it('builds ops the edit list schema accepts', async () => {
    const { EditOp } = await import('@shared/schema')
    for (const op of [
      ...transformOps(clip, { scale: 2, rotation: 10 }),
      ...mediaFieldOps(clip, { ducking: true }),
    ])
      expect(EditOp.safeParse(op).success).toBe(true)
  })
})

describe('newEffect', () => {
  const clip = fakeMediaClip({ id: 'clip_a', start: 10, duration: 4 })
  it('places beat effects at the offset, short', () => {
    expect(newEffect('zoomPunch', clip, 1.5)).toMatchObject({
      type: 'zoomPunch',
      offset: 1.5,
      duration: 0.35,
    })
    expect(newEffect('flash', clip, 0)).toMatchObject({ duration: 0.15 })
  })
  it('stretches look effects over the whole clip', () => {
    expect(newEffect('blackAndWhite', clip, 2)).toMatchObject({ offset: 0, duration: 4 })
    expect(newEffect('colorAdjust', clip).params).toHaveProperty('saturation')
  })
  it('keeps the effect inside the clip', () => {
    const e = newEffect('shake', clip, 99)
    expect(e.offset + e.duration).toBeLessThanOrEqual(4 + 1e-9)
    expect(newEffect('shake', clip, -3).offset).toBe(0)
  })
  it('is accepted by the engine', () => {
    const p = threeClips()
    const r = applyEditList(p, [
      { op: 'addEffect', clipId: 'clip_a', effect: newEffect('glitch', p.tracks[0]!.clips[0] as never, 2) },
    ])
    expect(r.results[0]!.ok).toBe(true)
  })
})

describe('text presets', () => {
  it('every preset produces a valid style and is recognised', () => {
    for (const p of TEXT_PRESETS) {
      const style = fullStyle({ ...presetPatch(p.id) })
      expect(matchingPreset(style)).toBe(p.id)
    }
  })
  it('clears a background when switching away from the bar', () => {
    const bar = fullStyle(presetPatch('bar')!)
    const next = fullStyle({ ...bar, ...presetPatch('bold') })
    expect(next.backgroundColor).toBeUndefined()
  })
  it('unknown presets give null', () => expect(presetPatch('nope')).toBeNull())
})

describe('captions', () => {
  it('shows engine-ish defaults when the project has no captions', () => {
    expect(captionSettings(fakeProject())).toMatchObject({
      enabled: false,
      mode: 'word',
      highlightColor: '#ffe600',
      y: 0.72,
    })
  })
  it('reads the first caption track', () => {
    const p = fakeProject()
    p.captions.push({
      id: 'cap_1',
      enabled: true,
      mode: 'phrase',
      style: fullStyle({ color: '#ff0000' }),
      highlightColor: '#00ff00',
      y: 0.2,
      maxWordsPerCue: 3,
      animation: 'pop',
      manuallyEdited: false,
      cues: [],
    })
    expect(captionSettings(p)).toMatchObject({
      enabled: true,
      mode: 'phrase',
      highlightColor: '#00ff00',
      y: 0.2,
    })
    expect(captionSettings(p).style.color).toBe('#ff0000')
  })
  it('builds one setCaptions op, turning captions on when a setting changes', () => {
    const cur = captionSettings(fakeProject())
    expect(captionOp(cur, { mode: 'phrase' })).toEqual({ op: 'setCaptions', enabled: true, mode: 'phrase' })
    expect(captionOp(cur, { enabled: false })).toEqual({ op: 'setCaptions', enabled: false })
    expect(captionOp(cur, { y: 2, style: { color: '#ffffff' } })).toEqual({
      op: 'setCaptions',
      enabled: true,
      y: 0.95,
      style: { color: '#ffffff' },
    })
  })
})

describe('caption presets', () => {
  it('each preset is one setCaptions op that turns captions on', () => {
    for (const p of CAPTION_PRESETS) {
      expect(captionPresetOp(p.id)).toMatchObject({ op: 'setCaptions', enabled: true, mode: p.mode, y: p.y })
    }
    expect(captionPresetOp('nope')).toBeNull()
  })
  it('recognises the preset the captions currently use', () => {
    for (const p of CAPTION_PRESETS) {
      const cap: CaptionSettings = {
        enabled: true,
        mode: p.mode,
        style: fullStyle(p.style),
        highlightColor: p.highlightColor,
        y: p.y,
      }
      expect(matchingCaptionPreset(cap)).toBe(p.id)
    }
    expect(matchingCaptionPreset(captionSettings(fakeProject()))).toBeNull()
  })
  it('offers the three looks', () => {
    expect(CAPTION_PRESETS.map((p) => p.label)).toEqual(['Bold yellow', 'White boxed', 'Minimal'])
  })
})
