import { describe, expect, it } from 'vitest'
import { EditOp } from './editlist'

describe('setClipProps / setTrackProps contract', () => {
  it('accepts the new clip fields', () => {
    const op = EditOp.parse({
      op: 'setClipProps',
      clipId: 'clip_a',
      fit: 'contain',
      ducking: true,
      transform: { scale: 1.2, y: 0.4 },
      animationIn: 'slideUp',
      animationOut: 'fade',
    })
    expect(op).toMatchObject({ fit: 'contain', transform: { scale: 1.2, y: 0.4 } })
    expect(op.op === 'setClipProps' && op.transform && 'x' in op.transform).toBe(false) // partial: no defaults filled
  })

  it('accepts track switches and rejects bad values', () => {
    expect(EditOp.parse({ op: 'setTrackProps', trackId: 'trk_a', muted: true, volume: 0.5 })).toMatchObject({
      muted: true,
    })
    expect(() => EditOp.parse({ op: 'setTrackProps', trackId: 'trk_a', volume: 9 })).toThrow()
    expect(() => EditOp.parse({ op: 'setClipProps', clipId: 'c', transform: { opacity: 2 } })).toThrow()
  })
})

describe('style and transform patches', () => {
  it('do not fill in defaults, so an update changes only what it names', () => {
    const op = EditOp.parse({ op: 'updateText', clipId: 'c', style: { color: '#000000' } })
    expect(op.op === 'updateText' && op.style).toEqual({ color: '#000000' })
    const add = EditOp.parse({ op: 'addText', text: 'hi', start: 0, duration: 1, style: { fontSize: 0.05 } })
    expect(add.op === 'addText' && add.style).toEqual({ fontSize: 0.05 })
  })
  it('reject unknown style fields', () => {
    expect(() => EditOp.parse({ op: 'updateText', clipId: 'c', style: { colour: '#000000' } })).toThrow()
  })
})
