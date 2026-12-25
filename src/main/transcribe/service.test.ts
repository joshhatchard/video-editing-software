import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { MediaAsset, TranscribeProgress } from '@shared/schema'
import { AbortError } from '../media/ffmpeg'
import { makeVideo, tempDir, testFfmpeg } from '../media/testMedia'
import { readWavInfo } from '../media/wav'
import { readFileSync } from 'node:fs'
import { MockTranscriber } from './mock'
import { createTranscribeService, overallProgress } from './service'
import type { Transcriber } from './types'

const assetFor = (path: string, over: Partial<MediaAsset> = {}): MediaAsset => ({
  id: 'med_a',
  kind: 'video',
  role: 'footage',
  path,
  name: 'clip.mp4',
  duration: 2,
  hasAudio: true,
  addedAt: '2026-12-25T00:00:00Z',
  ...over,
})

function setup(transcriber: Transcriber = new MockTranscriber()) {
  const dir = tempDir()
  const events: TranscribeProgress[] = []
  const svc = createTranscribeService({
    ffmpeg: testFfmpeg,
    transcriber,
    cacheDir: join(dir, 'transcripts'),
    emit: (p) => events.push(p),
  })
  return { dir, svc, events }
}

describe('overallProgress', () => {
  it('maps stages onto one bar', () => {
    expect(overallProgress('extracting-audio', 1)).toBeCloseTo(0.05)
    expect(overallProgress('loading-model', 0)).toBeCloseTo(0.05)
    expect(overallProgress('transcribing', 0.5)).toBeCloseTo(0.6)
    expect(overallProgress('done', 0)).toBe(1)
    expect(overallProgress('transcribing', 7)).toBe(1)
  })
})

describe('transcribe service (real ffmpeg)', { timeout: 60_000 }, () => {
  it('extracts 16 kHz mono audio, transcribes, and reports progress to done', async () => {
    let seen: { rate: number; channels: number } | null = null
    const inner = new MockTranscriber()
    const spy: Transcriber = {
      id: 'spy',
      transcribe: async (wavPath, id, opts) => {
        const info = readWavInfo(readFileSync(wavPath))
        seen = { rate: info.sampleRate, channels: info.channels }
        return inner.transcribe(wavPath, id, opts)
      },
    }
    const { dir, svc, events } = setup(spy)
    const file = makeVideo(join(dir, 'clip.mp4'), '64x64', 2)
    const t = await svc.run(assetFor(file))
    expect(seen).toEqual({ rate: 16000, channels: 1 })
    expect(t.mediaId).toBe('med_a')
    expect(t.words.length).toBeGreaterThan(5)
    expect(t.words.at(-1)!.end).toBeLessThanOrEqual(2.1)
    expect(events[0]!.stage).toBe('extracting-audio')
    expect(events.at(-1)).toMatchObject({ stage: 'done', progress: 1 })
    const progress = events.map((e) => e.progress)
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
  })

  it('reuses a cached transcript for the same file, with the new asset id', async () => {
    const mock = new MockTranscriber()
    const transcribe = vi.spyOn(mock, 'transcribe')
    const { dir, svc } = setup(mock)
    const file = makeVideo(join(dir, 'clip.mp4'), '64x64', 1)
    await svc.run(assetFor(file))
    const again = await svc.run(assetFor(file, { id: 'med_b' }))
    expect(transcribe).toHaveBeenCalledTimes(1)
    expect(again.mediaId).toBe('med_b')
  })

  it('cancels a running transcription', async () => {
    const slow: Transcriber = {
      id: 'slow',
      transcribe: (_w, _id, opts) =>
        new Promise((_res, rej) => opts.signal?.addEventListener('abort', () => rej(new AbortError()))),
    }
    const { dir, svc, events } = setup(slow)
    const file = makeVideo(join(dir, 'clip.mp4'), '64x64', 1)
    const p = svc.run(assetFor(file))
    await vi.waitUntil(() => events.some((e) => e.stage === 'extracting-audio'), { timeout: 10_000 })
    await new Promise((r) => setTimeout(r, 300))
    await svc.cancel('med_a')
    await expect(p).rejects.toThrow(/cancelled/i)
    expect(events.at(-1)).toMatchObject({ stage: 'failed', message: 'Cancelled' })
    // The asset can be started again afterwards (no stale "already running").
    const again = svc.run(assetFor(file))
    await vi.waitUntil(() => events.filter((e) => e.stage === 'extracting-audio').length > 1, {
      timeout: 10_000,
    })
    await new Promise((r) => setTimeout(r, 300))
    await svc.cancel('med_a')
    await expect(again).rejects.toBeInstanceOf(AbortError)
  })

  it('explains clips without audio and double starts', async () => {
    const { dir, svc } = setup()
    await expect(svc.run(assetFor('/x.mp4', { hasAudio: false }))).rejects.toThrow(/no audio/)
    const file = makeVideo(join(dir, 'clip.mp4'), '64x64', 1)
    const first = svc.run(assetFor(file))
    await expect(svc.run(assetFor(file))).rejects.toThrow(/already being transcribed/)
    await first
  })

  it('reports failures with the reason', async () => {
    const { svc, events } = setup()
    await expect(svc.run(assetFor('/nope/missing.mp4'))).rejects.toThrow()
    expect(events.at(-1)!.stage).toBe('failed')
  })
})
