import { describe, expect, it } from 'vitest'
import { SeekingFrameSource, type MediaHandle, type MediaLoader } from './seekingFrameSource'

function fakeLoader() {
  const opened: string[] = []
  const seeks: { handle: number; t: number }[] = []
  let n = 0
  const loader: MediaLoader = {
    async open(mediaId) {
      opened.push(mediaId)
      const id = n++
      let time = Number.NaN
      const h: MediaHandle = {
        image: { id } as unknown as CanvasImageSource,
        get time() {
          return time
        },
        async seek(t) {
          seeks.push({ handle: id, t })
          time = t
        },
        dispose: () => undefined,
      }
      return h
    },
  }
  return { loader, opened, seeks }
}

describe('SeekingFrameSource', () => {
  it('opens each file once and seeks before drawing', async () => {
    const f = fakeLoader()
    const src = new SeekingFrameSource(f.loader)
    expect(src.frame('a', 1)).toBeNull()
    await src.prepare([{ mediaId: 'a', sourceTime: 1 }])
    await src.prepare([{ mediaId: 'a', sourceTime: 1.5 }])
    expect(f.opened).toEqual(['a'])
    expect(f.seeks.map((s) => s.t)).toEqual([1, 1.5])
    expect(src.frame('a', 1.5)).toEqual({ id: 0 })
  })

  it('skips a seek when the handle already shows that time', async () => {
    const f = fakeLoader()
    const src = new SeekingFrameSource(f.loader)
    await src.prepare([{ mediaId: 'a', sourceTime: 2 }])
    await src.prepare([{ mediaId: 'a', sourceTime: 2 }])
    expect(f.seeks).toHaveLength(1)
  })

  it('uses a separate handle per position when one file is needed twice in a frame', async () => {
    const f = fakeLoader()
    const src = new SeekingFrameSource(f.loader)
    await src.prepare([
      { mediaId: 'a', sourceTime: 6.9 },
      { mediaId: 'a', sourceTime: 19.8 },
    ])
    expect(f.opened).toEqual(['a', 'a'])
    const near7 = src.frame('a', 6.9) as unknown as { id: number }
    const near20 = src.frame('a', 19.8) as unknown as { id: number }
    expect(near7.id).not.toBe(near20.id)

    // Next frame: each handle steps forward from where it is, not across the other one's position.
    f.seeks.length = 0
    await src.prepare([
      { mediaId: 'a', sourceTime: 6.933 },
      { mediaId: 'a', sourceTime: 19.866 },
    ])
    const byHandle = Object.fromEntries(f.seeks.map((s) => [s.handle, s.t]))
    expect(byHandle[near7.id]).toBe(6.933)
    expect(byHandle[near20.id]).toBe(19.866)
  })
})
