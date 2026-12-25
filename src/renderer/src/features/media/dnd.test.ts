import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAsset, fakeProject } from '@shared/engine/testing'
import type { EditOp } from '@shared/schema'
import { useEditor, type EditorState } from '../../store/editor'

const api = vi.hoisted(() => ({ library: { toAsset: vi.fn() } }))
vi.mock('../../lib/api', () => ({ api }))
const { dropMediaAt, dropOps, hasMediaDrag, MEDIA_DRAG_TYPE, readMediaDrag, setMediaDrag } =
  await import('./dnd')

/** A minimal DataTransfer for node tests. */
function fakeDt() {
  const data = new Map<string, string>()
  return {
    effectAllowed: 'none' as DataTransfer['effectAllowed'],
    setData: (t: string, v: string) => void data.set(t, v),
    getData: (t: string) => data.get(t) ?? '',
    get types() {
      return [...data.keys()]
    },
  }
}

const realApply = useEditor.getState().apply
let calls: EditOp[][]
beforeEach(() => {
  vi.clearAllMocks()
  useEditor.getState().load(fakeProject(), null)
  calls = []
  const apply: EditorState['apply'] = (list) => {
    const ops = Array.isArray(list) ? list : list.ops
    calls.push(ops)
    return {
      project: useEditor.getState().project,
      changed: true,
      results: ops.map((o, index) => ({ index, op: o.op, ok: true })),
    }
  }
  useEditor.setState({ apply })
  return () => useEditor.setState({ apply: realApply })
})

describe('drag payload', () => {
  it('round-trips and marks the drag as a copy', () => {
    const dt = fakeDt()
    setMediaDrag(dt, { source: 'library', libraryItemId: 'lib_cat', name: 'shocked cat' })
    expect(dt.effectAllowed).toBe('copy')
    expect(hasMediaDrag(dt)).toBe(true)
    expect(dt.getData('text/plain')).toBe('shocked cat')
    expect(readMediaDrag(dt)).toEqual({ source: 'library', libraryItemId: 'lib_cat', name: 'shocked cat' })
  })
  it('ignores other drags and junk', () => {
    const dt = fakeDt()
    expect(hasMediaDrag(dt)).toBe(false)
    expect(readMediaDrag(dt)).toBeNull()
    dt.setData(MEDIA_DRAG_TYPE, '{"source":"project"}')
    expect(readMediaDrag(dt)).toBeNull()
    dt.setData(MEDIA_DRAG_TYPE, 'not json')
    expect(readMediaDrag(dt)).toBeNull()
  })
})

describe('dropOps', () => {
  it('follows the track it was dropped on', () => {
    const meme = { ...fakeAsset('m'), role: 'meme' as const }
    expect(dropOps(meme, 3, 'main')[0]).toMatchObject({ op: 'insertMedia', placement: 'main', start: 3 })
    expect(dropOps(meme, 3, 'audio')[0]).toMatchObject({ placement: 'audio' })
    expect(dropOps(meme, 3)[0]).toMatchObject({ placement: 'overlay' })
  })
  it('keeps sounds on audio and music as music', () => {
    const sfx = { ...fakeAsset('s'), kind: 'audio' as const, role: 'sfx' as const }
    expect(dropOps(sfx, 1, 'overlay')[0]).toMatchObject({ placement: 'audio' })
    const song = { ...fakeAsset('song'), kind: 'audio' as const, role: 'music' as const }
    expect(dropOps(song, 0, 'main')[0]).toMatchObject({ op: 'addMusic' })
  })
})

describe('dropMediaAt', () => {
  it('places project media at the drop time', async () => {
    expect(await dropMediaAt({ source: 'project', mediaId: 'med_a', name: 'a' }, 5, 'overlay')).toBeNull()
    expect(calls[0]).toEqual([
      expect.objectContaining({ op: 'insertMedia', mediaId: 'med_a', start: 5, placement: 'overlay' }),
    ])
  })
  it('turns a library clip into project media first', async () => {
    api.library.toAsset.mockResolvedValue({
      ...fakeAsset('med_cat', 2),
      role: 'meme',
      path: '/clips/cat.mp4',
      libraryItemId: 'lib_cat',
    })
    expect(await dropMediaAt({ source: 'library', libraryItemId: 'lib_cat', name: 'cat' }, 2)).toBeNull()
    expect(useEditor.getState().project.media.map((m) => m.id)).toContain('med_cat')
    expect(calls[0]).toEqual([expect.objectContaining({ mediaId: 'med_cat', placement: 'overlay' })])
  })
  it('explains failures', async () => {
    expect(await dropMediaAt({ source: 'project', mediaId: 'gone', name: 'x' }, 0)).toMatch(/no longer/)
    api.library.toAsset.mockRejectedValue(new Error('moved or deleted'))
    expect(await dropMediaAt({ source: 'library', libraryItemId: 'x', name: 'x' }, 0)).toBe(
      'moved or deleted',
    )
  })
})
