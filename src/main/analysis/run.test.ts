import { describe, expect, it, vi } from 'vitest'
import { AnalysisResult, type TimeRange } from '@shared/schema'
import { fakeAsset } from '@shared/engine/testing'
import { speak } from '@shared/analysis/testing'
import type { AudioLevels } from './levels'
import { runAnalysis, type AnalysisDeps } from './run'

const now = (): string => '2026-01-01T00:00:00.000Z'
const deps = (
  silences: TimeRange[] | Error,
): AnalysisDeps & { detect: ReturnType<typeof vi.fn>; levels: ReturnType<typeof vi.fn> } => {
  const detect = vi.fn(async () => {
    if (silences instanceof Error) throw silences
    return silences
  })
  const levels = vi.fn(async () => quietRoom)
  return { ffmpegPath: '/bin/ffmpeg', detect, levels, now, log: () => {} }
}
const quietRoom: AudioLevels = {
  noiseFloorDb: -70,
  medianDb: -30,
  speechDb: -18,
  windows: 400,
  envelope: { step: 0.01, db: [] },
}

describe('runAnalysis', () => {
  it('measures silences with ffmpeg using the settings and returns merged cuts', async () => {
    const asset = fakeAsset('med_a', 6)
    const t = speak('[1.0] so um I I think [1.0] yes.', { mediaId: 'med_a' })
    const d = deps([{ start: 0, end: 1 }])
    const res = await runAnalysis(d, asset, t, { silenceThresholdDb: -42 })
    expect(() => AnalysisResult.parse(res)).not.toThrow()
    expect(d.detect).toHaveBeenCalledWith(
      '/bin/ffmpeg',
      asset.path,
      expect.objectContaining({ thresholdDb: -42, minDuration: 0.15, duration: 6 }),
    )
    expect(res.silences).toEqual([{ start: 0, end: 1 }])
    const reasons = res.suggestions.map((c) => c.reason)
    expect(reasons).toContain('dead-air-start')
    expect(reasons).toContain('stutter')
    expect(reasons).toContain('dead-air-end')
  })

  it('raises the silence threshold in a noisy room and says so', async () => {
    const log = vi.fn()
    const d = { ...deps([]), log }
    d.levels.mockResolvedValue({ ...quietRoom, noiseFloorDb: -40 })
    await runAnalysis(d, fakeAsset('med_a', 6), null)
    expect(d.detect).toHaveBeenCalledWith(
      '/bin/ffmpeg',
      expect.any(String),
      expect.objectContaining({ thresholdDb: -33.4 }),
    )
    expect(log).toHaveBeenCalledWith(expect.stringContaining('silence threshold raised to -33.4 dB'))
  })

  it('still measures silences when the level pass fails', async () => {
    const d = deps([{ start: 1, end: 2 }])
    d.levels.mockRejectedValue(new Error('nope'))
    const res = await runAnalysis(d, fakeAsset('med_a', 6), null)
    expect(d.detect).toHaveBeenCalledWith(
      '/bin/ffmpeg',
      expect.any(String),
      expect.objectContaining({ thresholdDb: -38 }),
    )
    expect(res.silences).toEqual([{ start: 1, end: 2 }])
  })

  it('falls back to word timings when ffmpeg fails', async () => {
    const log = vi.fn()
    const d = { ...deps(new Error('boom')), log }
    const t = speak('hello [1.0] world', { mediaId: 'med_a' })
    const res = await runAnalysis(d, fakeAsset('med_a', 2), t)
    expect(log).toHaveBeenCalledWith(expect.stringContaining('silence detection failed'))
    expect(res.silences).toEqual([
      { start: 0.3, end: 1.3 },
      { start: 1.6, end: 2 },
    ])
    expect(res.suggestions.find((c) => c.reason === 'silence')?.confidence).toBe(0.7)
  })

  it('skips ffmpeg for media without audio and returns nothing for images', async () => {
    const d = deps([])
    const silent = { ...fakeAsset('med_v', 5), hasAudio: false }
    await runAnalysis(d, silent, null)
    expect(d.detect).not.toHaveBeenCalled()
    const img = { ...fakeAsset('med_i', 0), kind: 'image' as const, hasAudio: false }
    const res = await runAnalysis(d, img, null)
    expect(res).toEqual({ mediaId: 'med_i', silences: [], suggestions: [], retakes: [], createdAt: now() })
  })

  it('ignores a transcript that belongs to another file', async () => {
    const d = deps([])
    const t = speak('um hello', { mediaId: 'med_other' })
    const res = await runAnalysis(d, fakeAsset('med_a', 2), t)
    expect(res.suggestions.some((c) => c.reason === 'filler')).toBe(false)
  })

  it('passes cancellation through', async () => {
    const ac = new AbortController()
    const d = deps([])
    d.detect.mockImplementation(async () => {
      ac.abort()
      throw new Error('Silence detection was cancelled')
    })
    await expect(runAnalysis(d, fakeAsset('med_a', 2), null, undefined, ac.signal)).rejects.toThrow(
      /cancelled/,
    )
  })
})
