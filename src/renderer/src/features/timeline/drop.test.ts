import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeAsset, fakeMediaClip, fakeProject } from '@shared/engine/testing'
import type { MediaAsset, MediaRole } from '@shared/schema'
import { useEditor } from '../../store/editor'
import { MEDIA_DRAG_TYPE } from '../media/dnd'
import { acceptsDrag, dropFilesAt, dropTargetFor, handleTimelineDrop, sequenceOps } from './drop'

const importMock = vi.fn<(paths: string[], role: MediaRole) => Promise<MediaAsset[]>>()
vi.mock('../../lib/api', () => ({
  api: {
    media: { import: (p: string[], r: MediaRole) => importMock(p, r) },
    files: { pathFor: (f: { name: string }) => `/Users/me/${f.name}` },
    library: { toAsset: vi.fn() },
  },
}))

const asset = (id: string, over: Partial<MediaAsset> = {}): MediaAsset => ({ ...fakeAsset(id, 4), ...over })

beforeEach(() => {
  importMock.mockReset()
  const p = fakeProject()
  p.tracks[0]!.clips = [fakeMediaClip({ id: 'a', start: 0, duration: 5 })]
  useEditor.getState().load(p, null)
})

describe('drop helpers', () => {
  it('accepts bin items and files only', () => {
    expect(acceptsDrag([MEDIA_DRAG_TYPE, 'text/plain'])).toBe(true)
    expect(acceptsDrag(['Files'])).toBe(true)
    expect(acceptsDrag(['text/plain'])).toBe(false)
  })

  it('maps tracks to placements', () => {
    const p = fakeProject()
    expect(dropTargetFor(p.tracks[0])).toBe('main')
    expect(dropTargetFor(p.tracks[1])).toBe('overlay')
    expect(dropTargetFor(p.tracks[2])).toBeUndefined() // text
    expect(dropTargetFor(p.tracks[3])).toBe('audio')
    expect(dropTargetFor(undefined)).toBeUndefined()
  })

  it('lays several assets end to end', () => {
    const ops = sequenceOps(
      [asset('v1'), asset('img', { kind: 'image', role: 'broll', duration: 0 }), asset('v2')],
      3,
      'overlay',
    )
    expect(ops.map((o) => [(o as { mediaId: string }).mediaId, (o as { start: number }).start])).toEqual([
      ['v1', 3],
      ['img', 7],
      ['v2', 9],
    ])
    expect(ops.every((o) => o.op === 'insertMedia' && o.placement === 'overlay')).toBe(true)
  })
})

describe('dropping files from the desktop', () => {
  it('imports, adds and places them at the drop point as overlay clips', async () => {
    importMock.mockImplementation(async (paths, role) =>
      paths.map((p, i) => ({ ...asset(`new${i}`), path: p, name: p.split('/').pop()!, role })),
    )
    const err = await dropFilesAt([{ name: 'cat.mp4' } as File], 2, 'overlay')
    expect(err).toBeNull()
    expect(importMock).toHaveBeenCalledWith(['/Users/me/cat.mp4'], 'footage')
    const p = useEditor.getState().project
    expect(p.media.map((m) => m.name)).toContain('cat.mp4')
    const overlay = p.tracks[1]!.clips
    expect(overlay).toHaveLength(1)
    expect(overlay[0]).toMatchObject({ start: 2, duration: 4 })
  })

  it('reuses media already in the reel', async () => {
    const existing = useEditor.getState().project.media[0]!
    importMock.mockResolvedValue([{ ...existing, id: 'dup' }])
    await dropFilesAt([{ name: 'x.mp4' } as File], 6, 'overlay')
    const p = useEditor.getState().project
    expect(p.media).toHaveLength(1)
    expect(p.tracks[1]!.clips[0]).toMatchObject({ mediaId: existing.id, start: 6 })
  })

  it('explains files it cannot use', async () => {
    expect(await dropFilesAt([{ name: 'notes.txt' } as File], 0)).toMatch(/aren’t video, audio or images/)
    importMock.mockRejectedValue(new Error('ffprobe failed'))
    expect(await dropFilesAt([{ name: 'a.mov' } as File], 0)).toMatch(/ffprobe failed/)
  })
})

describe('handleTimelineDrop', () => {
  it('places a bin item with the target track kind', async () => {
    const payload = JSON.stringify({ source: 'project', mediaId: 'med_a', name: 'med_a.mp4' })
    const dt = {
      types: [MEDIA_DRAG_TYPE],
      getData: (t: string) => (t === MEDIA_DRAG_TYPE ? payload : ''),
      files: [] as unknown as FileList,
    }
    expect(await handleTimelineDrop(dt, 8, 'overlay')).toBeNull()
    expect(useEditor.getState().project.tracks[1]!.clips[0]).toMatchObject({ mediaId: 'med_a', start: 8 })
  })

  it('ignores drops with nothing for it', async () => {
    const dt = { types: ['text/plain'], getData: () => 'hi', files: [] as unknown as FileList }
    expect(await handleTimelineDrop(dt, 0)).toBeNull()
  })
})
