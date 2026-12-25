import { describe, expect, it } from 'vitest'
import { fakeAsset, fakeProject } from '@shared/engine/testing'
import type { LibraryItem, MediaAsset } from '@shared/schema'
import {
  addAssets,
  bpmOf,
  musicFacets,
  musicSummary,
  droppedPaths,
  filtersFor,
  formatDuration,
  groupByRole,
  groupDroppedPaths,
  kindOfPath,
  parseTags,
  placeAssetOps,
  removeUnusedAsset,
  tagCounts,
  usedMediaIds,
} from './mediaLogic'

const asset = (id: string, over: Partial<MediaAsset> = {}): MediaAsset => ({ ...fakeAsset(id), ...over })

describe('file types', () => {
  it('knows kinds by extension, case-insensitively', () => {
    expect(kindOfPath('/a/B.MOV')).toBe('video')
    expect(kindOfPath('C:\\x\\song.mp3')).toBe('audio')
    expect(kindOfPath('/a/face.JPG')).toBe('image')
    expect(kindOfPath('/a/notes.txt')).toBeNull()
  })
  it('offers audio-only filters for music', () => {
    expect(filtersFor('music')).toEqual([
      { name: 'Audio', extensions: expect.arrayContaining(['mp3', 'wav']) },
    ])
    expect(filtersFor('meme')[0]!.extensions).toEqual(expect.arrayContaining(['mp4', 'gif', 'png']))
  })
  it('sorts dropped files into roles and skips unknown files', () => {
    expect(groupDroppedPaths(['/a.mp4', '/b.mp3', '/c.png', '/d.txt', '/e.mov'])).toEqual({
      footage: ['/a.mp4', '/e.mov'],
      music: ['/b.mp3'],
      broll: ['/c.png'],
    })
  })
  it('reads dropped paths through a resolver or File.path', () => {
    const a = Object.assign(new Blob(['x']), { name: 'a.mp4', path: '/legacy/a.mp4' }) as unknown as File
    const b = Object.assign(new Blob(['x']), { name: 'b.mp4' }) as unknown as File
    expect(droppedPaths([a, b])).toEqual(['/legacy/a.mp4'])
    expect(droppedPaths([a, b], (f) => `/resolved/${f.name}`)).toEqual(['/resolved/a.mp4', '/resolved/b.mp4'])
  })
})

describe('project media', () => {
  it('adds new assets and skips files already imported with the same role', () => {
    const p = fakeProject()
    const dup = asset('med_dup', { path: p.media[0]!.path })
    const sameFileOtherRole = asset('med_meme', { path: p.media[0]!.path, role: 'meme' })
    const fresh = asset('med_new', { path: '/clips/new.mp4' })
    const { project, added } = addAssets(p, [dup, sameFileOtherRole, fresh, fresh])
    expect(added.map((a) => a.id)).toEqual(['med_meme', 'med_new'])
    expect(project.media).toHaveLength(3)
    expect(p.media).toHaveLength(1) // input untouched
  })
  it('returns the same project when nothing is new', () => {
    const p = fakeProject()
    expect(addAssets(p, [asset('x', { path: p.media[0]!.path })]).project).toBe(p)
  })
  it('only removes assets no clip uses', () => {
    const p = fakeProject()
    p.media.push(asset('med_spare', { path: '/spare.mp4' }))
    p.transcripts.med_spare = { mediaId: 'med_spare', language: 'en', words: [], segments: [] } as never
    expect(usedMediaIds(p)).toEqual(new Set(['med_a']))
    expect(removeUnusedAsset(p, 'med_a')).toBe(p)
    const next = removeUnusedAsset(p, 'med_spare')
    expect(next.media.map((m) => m.id)).toEqual(['med_a'])
    expect(next.transcripts.med_spare).toBeUndefined()
  })
  it('groups by role in a fixed order', () => {
    const g = groupByRole([asset('m', { role: 'music' }), asset('f'), asset('x', { role: 'meme' })])
    expect(g.map((x) => x.role)).toEqual(['footage', 'meme', 'music'])
  })
})

describe('placeAssetOps', () => {
  it('puts music under the edit with ducking', () => {
    expect(placeAssetOps(asset('m', { role: 'music', kind: 'audio' }), 3)).toEqual([
      { op: 'addMusic', mediaId: 'm', start: 3, volume: 0.25, duckUnderSpeech: true },
    ])
  })
  it('puts memes on the overlay track, stills for 2 s', () => {
    expect(placeAssetOps(asset('v', { role: 'meme' }), 1)[0]).toMatchObject({
      op: 'insertMedia',
      placement: 'overlay',
      start: 1,
    })
    expect(placeAssetOps(asset('v', { role: 'meme' }), 1)[0]).not.toHaveProperty('duration')
    expect(placeAssetOps(asset('i', { role: 'meme', kind: 'image', duration: 0 }), 0)[0]).toMatchObject({
      duration: 2,
    })
  })
  it('puts sound effects and voiceover on audio, footage on main, never before 0', () => {
    expect(placeAssetOps(asset('s', { role: 'sfx', kind: 'audio' }), 2)[0]).toMatchObject({
      placement: 'audio',
    })
    expect(placeAssetOps(asset('vo', { role: 'voiceover', kind: 'audio' }), 2)[0]).toMatchObject({
      placement: 'audio',
    })
    expect(placeAssetOps(asset('f'), -1)[0]).toMatchObject({ placement: 'main', start: 0 })
  })
})

describe('text helpers', () => {
  it('parses tags like the library store', () => {
    expect(parseTags(' Shock, awkward #Reaction,, shock ')).toEqual(['shock', 'awkward', 'reaction'])
  })
  it('counts tags', () => {
    const items = [{ tags: ['a', 'b'] }, { tags: ['b'] }] as LibraryItem[]
    expect(tagCounts(items)).toEqual([
      { tag: 'b', count: 2 },
      { tag: 'a', count: 1 },
    ])
  })
  it('formats durations', () => {
    expect(formatDuration(0)).toBe('–')
    expect(formatDuration(3.4)).toBe('0:03')
    expect(formatDuration(75)).toBe('1:15')
  })
})

describe('music helpers', () => {
  const item = (tags: string[]) => ({ tags }) as LibraryItem
  it('reads BPM', () => {
    expect(bpmOf(['upbeat', '124 bpm'])).toBe(124)
    expect(bpmOf(['upbeat'])).toBeNull()
  })
  it('splits tempo and mood facets', () => {
    expect(
      musicFacets([item(['124 bpm', 'upbeat', 'hype']), item(['80 bpm', 'slow', 'hype', 'sad'])]),
    ).toEqual({
      tempo: ['slow', 'upbeat'],
      moods: ['hype', 'sad'],
    })
  })
  it('summarises a track', () => {
    expect(musicSummary({ tags: ['124 bpm', 'upbeat', 'energetic', 'hype', 'happy'] } as LibraryItem)).toBe(
      '124 bpm · upbeat · hype, happy',
    )
    expect(musicSummary({ tags: [] as string[] } as LibraryItem)).toBe('')
  })
})
