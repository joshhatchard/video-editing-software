import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MediaAsset } from '@shared/schema'
import { cacheKey, createMediaImporter, defaultRole } from './importer'
import { PEAKS_PER_SECOND } from './peaks'
import { makeImage, makeTone, makeVideo, tempDir, testFfmpeg, testFfprobe } from './testMedia'

const setup = () => {
  const dir = tempDir()
  const logs: string[] = []
  let n = 0
  const importer = createMediaImporter({
    ffmpeg: testFfmpeg,
    ffprobe: testFfprobe,
    cacheRoot: join(dir, 'cache'),
    newId: () => `med_${++n}`,
    now: () => new Date('2026-12-25T00:00:00Z'),
    log: (m) => logs.push(m),
  })
  return { dir, importer, logs }
}

describe('cacheKey', () => {
  it('changes when the file changes', () => {
    expect(cacheKey('/a.mp4', 10, 1)).toBe(cacheKey('/a.mp4', 10, 1))
    expect(cacheKey('/a.mp4', 10, 1)).not.toBe(cacheKey('/a.mp4', 11, 1))
    expect(cacheKey('/a.mp4', 10, 1)).not.toBe(cacheKey('/a.mp4', 10, 2000))
  })
  it('defaults audio to music and everything else to footage', () => {
    expect(defaultRole('audio')).toBe('music')
    expect(defaultRole('video')).toBe('footage')
  })
})

describe('media importer (real ffmpeg)', { timeout: 60_000 }, () => {
  it('imports a small H.264 video: probe, thumbnail, peaks, no proxy', async () => {
    const { dir, importer } = setup()
    const file = makeVideo(join(dir, 'clip.mp4'), '180x320', 1)
    const [asset] = await importer.importFiles([file])
    expect(() => MediaAsset.parse(asset)).not.toThrow()
    expect(asset).toMatchObject({
      id: 'med_1',
      kind: 'video',
      role: 'footage',
      path: file,
      name: 'clip.mp4',
      width: 180,
      height: 320,
      fps: 30,
      hasAudio: true,
      addedAt: '2026-12-25T00:00:00.000Z',
    })
    expect(asset!.duration).toBeGreaterThan(0.9)
    expect(asset!.proxyPath).toBeUndefined()
    expect(existsSync(asset!.thumbnailPath!)).toBe(true)
    const peaks = JSON.parse(readFileSync(asset!.waveformPath!, 'utf8')) as number[]
    expect(peaks.length).toBeGreaterThanOrEqual(PEAKS_PER_SECOND * 0.9)
    expect(Math.max(...peaks)).toBeGreaterThan(0.1)
  })

  it('makes an upright 720p-or-smaller H.264 proxy for files Chromium may not play', async () => {
    const { dir, importer } = setup()
    const file = makeVideo(join(dir, 'clip.mkv'), '180x320', 1)
    const [asset] = await importer.importFiles([file])
    expect(asset!.proxyPath).toMatch(/proxy\.mp4$/)
    expect(statSync(asset!.proxyPath!).size).toBeGreaterThan(0)
  })

  it('imports audio (role music, peaks, no thumbnail) and images (no duration, thumbnail)', async () => {
    const { dir, importer } = setup()
    const wav = makeTone(join(dir, 'beat.wav'), 1, 0.5)
    const png = makeImage(join(dir, 'meme.png'))
    const [a, i] = await importer.importFiles([wav, png])
    expect(a).toMatchObject({ kind: 'audio', role: 'music', hasAudio: true, thumbnailPath: undefined })
    expect(a!.waveformPath).toBeDefined()
    expect(i).toMatchObject({
      kind: 'image',
      role: 'footage',
      duration: 0,
      width: 64,
      height: 48,
      hasAudio: false,
    })
    expect(existsSync(i!.thumbnailPath!)).toBe(true)
  })

  it('uses the role the caller gives', async () => {
    const { dir, importer } = setup()
    const [asset] = await importer.importFiles([makeVideo(join(dir, 'm.mp4'))], 'meme')
    expect(asset!.role).toBe('meme')
  })

  it('reuses the cache on re-import and gives each asset a new id', async () => {
    const { dir, importer } = setup()
    const file = makeVideo(join(dir, 'clip.mp4'))
    const [a] = await importer.importFiles([file])
    const thumbTime = statSync(a!.thumbnailPath!).mtimeMs
    const [b] = await importer.importFiles([file])
    expect(b!.id).not.toBe(a!.id)
    expect(b!.thumbnailPath).toBe(a!.thumbnailPath)
    expect(statSync(b!.thumbnailPath!).mtimeMs).toBe(thumbTime)
  })

  it('returns the files that worked and logs the ones that did not', async () => {
    const { dir, importer, logs } = setup()
    const junk = join(dir, 'notes.txt')
    writeFileSync(junk, 'hello')
    const assets = await importer.importFiles([makeTone(join(dir, 'a.wav')), junk])
    expect(assets).toHaveLength(1)
    expect(logs.join('\n')).toMatch(/notes\.txt isn't a video, audio or image file/)
  })

  it('throws with the reason when nothing could be imported', async () => {
    const { dir, importer } = setup()
    await expect(importer.importFiles([join(dir, 'missing.mp4')])).rejects.toThrow(/missing\.mp4|ENOENT/)
  })

  it('reads cached peaks, and computes them when an asset has none', async () => {
    const { dir, importer } = setup()
    const [asset] = await importer.importFiles([makeTone(join(dir, 'a.wav'), 1)])
    const cachedPeaks = await importer.waveform(asset!)
    const fresh = await importer.waveform({ ...asset!, waveformPath: undefined })
    expect(fresh).toEqual(cachedPeaks)
    expect(await importer.waveform({ ...asset!, hasAudio: false, waveformPath: undefined })).toEqual([])
  })
})
