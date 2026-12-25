import { describe, expect, it } from 'vitest'
import { EditList, MediaClip } from './index'
import { fakeMediaClip } from '../engine/testing'
import { describeOp } from '../ai/describe'

describe('keyframes contract', () => {
  it('parses a setKeyframes op and fills the default easing', () => {
    const list = EditList.parse({
      summary: 'Punch in on the joke.',
      ops: [
        {
          op: 'setKeyframes',
          clipId: 'clip_main',
          keyframes: {
            scale: [
              { t: 0, value: 1 },
              { t: 0.2, value: 1.25, easing: 'easeOut' },
            ],
          },
        },
      ],
    })
    const op = list.ops[0]!
    expect(op.op === 'setKeyframes' && op.keyframes.scale?.[0]?.easing).toBe('easeInOut')
  })

  it('clips without keyframes still parse, and clips with them round-trip', () => {
    expect(MediaClip.parse(fakeMediaClip({ id: 'a', start: 0, duration: 1 })).keyframes).toBeUndefined()
    const withKf = {
      ...fakeMediaClip({ id: 'a', start: 0, duration: 1 }),
      keyframes: { opacity: [{ t: 0, value: 0, easing: 'linear' }] },
    }
    expect(MediaClip.parse(withKf).keyframes).toEqual(withKf.keyframes)
  })

  it('keeps speed changes between 0.5x and 2x', () => {
    const parse = (speed: number) =>
      EditList.safeParse({ summary: '', ops: [{ op: 'setClipProps', clipId: 'c', speed }] }).success
    expect([0.4, 0.5, 1.5, 2, 2.5].map(parse)).toEqual([false, true, true, true, false])
  })

  it('reads well in the AI review list', () => {
    expect(
      describeOp({
        op: 'setKeyframes',
        clipId: 'c',
        keyframes: { scale: [{ t: 0, value: 1, easing: 'linear' }], x: [] },
      }),
    ).toBe('Animate a clip: scale, x (static)')
  })
})
