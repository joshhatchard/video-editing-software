import { describe, expect, it, vi } from 'vitest'
import { resolveEditList, withAssets, type ResolveDeps } from './resolve'
import { describeOp, time } from './describe'
import { applyEditList } from '../engine'
import { fakeAsset, fakeProject } from '../engine/testing'
import type { EditList, MediaAsset } from '../schema'

const memeAsset = (id: string, libraryItemId?: string): MediaAsset => ({
  ...fakeAsset(id, 2),
  role: 'meme',
  libraryItemId,
})

function deps(over: Partial<ResolveDeps> = {}): ResolveDeps {
  return {
    libraryToAsset: vi.fn(async (id: string) => memeAsset(`med_${id}`)),
    speak: vi.fn(async () => ({ path: '/tmp/vo.aiff', duration: 1.5 })),
    importAudio: vi.fn(async (path: string) => ({
      ...fakeAsset('med_vo', 1.5),
      kind: 'audio' as const,
      path,
    })),
    ...over,
  }
}

describe('resolveEditList', () => {
  it('turns library references into project media, once per item', async () => {
    const d = deps()
    const list: EditList = {
      summary: 'memes',
      ops: [
        {
          op: 'insertMedia',
          libraryItemId: 'lib_cat',
          start: 2,
          sourceIn: 0,
          placement: 'overlay',
          muteOriginal: false,
          reason: 'punchline',
        },
        {
          op: 'insertMedia',
          libraryItemId: 'lib_cat',
          start: 9,
          sourceIn: 0,
          placement: 'overlay',
          muteOriginal: false,
        },
      ],
    }
    const out = await resolveEditList(fakeProject(), list, d)
    expect(d.libraryToAsset).toHaveBeenCalledTimes(1)
    expect(out.newAssets.map((a) => a.id)).toEqual(['med_lib_cat'])
    expect(out.newAssets[0]!.libraryItemId).toBe('lib_cat')
    expect(out.editList.ops).toHaveLength(2)
    for (const op of out.editList.ops) {
      expect(op).toMatchObject({ op: 'insertMedia', mediaId: 'med_lib_cat' })
      expect(op).not.toHaveProperty('libraryItemId')
    }
    expect(out.editList.ops[0]!.reason).toBe('punchline')
    expect(out.problems).toEqual([])
  })

  it('reuses an asset already in the project for that library item', async () => {
    const p = fakeProject()
    p.media.push(memeAsset('med_existing', 'lib_cat'))
    const d = deps()
    const out = await resolveEditList(
      p,
      {
        summary: '',
        ops: [{ op: 'addMusic', libraryItemId: 'lib_cat', start: 0, volume: 0.2, duckUnderSpeech: true }],
      },
      d,
    )
    expect(d.libraryToAsset).not.toHaveBeenCalled()
    expect(out.newAssets).toEqual([])
    expect(out.editList.ops[0]).toMatchObject({ op: 'addMusic', mediaId: 'med_existing' })
  })

  it('speaks voiceover text and places it as audio', async () => {
    const d = deps()
    const out = await resolveEditList(
      fakeProject(),
      { summary: '', ops: [{ op: 'addVoiceover', text: 'Wait for it', start: 3, voiceId: 'Daniel' }] },
      d,
    )
    expect(d.speak).toHaveBeenCalledWith({ text: 'Wait for it', voiceId: 'Daniel', rate: undefined })
    expect(d.importAudio).toHaveBeenCalledWith('/tmp/vo.aiff')
    expect(out.newAssets[0]).toMatchObject({ id: 'med_vo', role: 'voiceover' })
    expect(out.editList.ops[0]).toMatchObject({
      op: 'insertMedia',
      mediaId: 'med_vo',
      start: 3,
      placement: 'audio',
    })
    expect(out.editList.ops[0]!.reason).toContain('Wait for it')
  })

  it('drops only the ops whose outside part failed and reports them', async () => {
    const d = deps({ libraryToAsset: vi.fn(async () => Promise.reject(new Error('Clip file is missing'))) })
    const out = await resolveEditList(
      fakeProject(),
      {
        summary: '',
        ops: [
          { op: 'cutSource', mediaId: 'med_a', sourceStart: 1, sourceEnd: 2 },
          {
            op: 'insertMedia',
            libraryItemId: 'lib_gone',
            start: 1,
            sourceIn: 0,
            placement: 'overlay',
            muteOriginal: false,
          },
          { op: 'insertMedia', start: 1, sourceIn: 0, placement: 'overlay', muteOriginal: false },
        ],
      },
      d,
    )
    expect(out.editList.ops.map((o) => o.op)).toEqual(['cutSource'])
    expect(out.problems).toEqual([
      { index: 1, op: 'insertMedia', error: 'Clip file is missing' },
      { index: 2, op: 'insertMedia', error: 'needs a mediaId or a libraryItemId' },
    ])
  })

  it('leaves ops without outside parts untouched', async () => {
    const list: EditList = {
      summary: 's',
      ops: [
        { op: 'setCaptions', enabled: true, mode: 'word' },
        { op: 'addText', text: 'hi', start: 0, duration: 1, role: 'headline' },
      ],
    }
    const out = await resolveEditList(fakeProject(), list, deps())
    expect(out.editList).toEqual(list)
  })
})

describe('withAssets', () => {
  it('appends new media without duplicates and keeps the project when nothing is new', () => {
    const p = fakeProject()
    expect(withAssets(p, [])).toBe(p)
    expect(withAssets(p, [fakeAsset('med_a')])).toBe(p)
    const next = withAssets(p, [memeAsset('med_m')])
    expect(next.media.map((m) => m.id)).toEqual(['med_a', 'med_m'])
    expect(p.media).toHaveLength(1)
  })

  it('produces a project the engine applies as one step: cut, meme cutaway and voiceover', async () => {
    const p = fakeProject()
    const out = await resolveEditList(
      p,
      {
        summary: '',
        ops: [
          { op: 'cutSource', mediaId: 'med_a', sourceStart: 5, sourceEnd: 6, reason: 'um' },
          {
            op: 'insertMedia',
            libraryItemId: 'lib_cat',
            start: 2,
            sourceIn: 0,
            duration: 1,
            placement: 'overlay',
            muteOriginal: false,
          },
          { op: 'addVoiceover', text: 'Wait for it', start: 8 },
        ],
      },
      deps(),
    )
    const result = applyEditList(withAssets(p, out.newAssets), out.editList)
    expect(result.results.map((r) => r.ok)).toEqual([true, true, true])
    expect(result.project.media.map((m) => m.id)).toEqual(['med_a', 'med_lib_cat', 'med_vo'])
  })
})

describe('describeOp', () => {
  it('describes ops in plain words', () => {
    const p = fakeProject()
    expect(
      describeOp(
        { op: 'cutSource', mediaId: 'med_a', sourceStart: 3.2, sourceEnd: 4.15, cause: 'dead-air-start' },
        p,
      ),
    ).toBe('Cut 0:03.2–0:04.2 of med_a.mp4 (dead air start)')
    expect(describeOp({ op: 'setCaptions', enabled: true, mode: 'word' })).toBe('Captions on (word by word)')
    expect(
      describeOp({ op: 'addTransition', fromClipId: 'a', toClipId: 'b', type: 'dipToBlack', duration: 0.3 }),
    ).toBe('Add dip to black transition')
    expect(
      describeOp(
        {
          op: 'insertMedia',
          mediaId: 'med_a',
          start: 2,
          sourceIn: 0,
          duration: 1.25,
          placement: 'overlay',
          muteOriginal: false,
        },
        p,
      ),
    ).toBe('Cut away to med_a.mp4 at 0:02.0 for 1.25s')
    expect(
      describeOp({ op: 'addText', text: 'POV: you edit at 3am', start: 0, duration: 10, role: 'headline' }),
    ).toBe('Headline "POV: you edit at 3am" at 0:00.0')
  })

  it('formats times as m:ss.s', () => {
    expect(time(0)).toBe('0:00.0')
    expect(time(65.27)).toBe('1:05.3')
  })
})
