import { describe, expect, it } from 'vitest'
import { createProject } from '@shared/engine'
import { fakeProject } from '@shared/engine/testing'
import type { RenderJob } from '@shared/schema'
import { buildPreset, canExport, defaultFileName, formatTimeLeft, outputSize, timeLeft } from './presets'

describe('export presets', () => {
  it('exports 9:16 at 1080x1920 or 720x1280', () => {
    const p = fakeProject()
    expect(outputSize(p, 'full')).toEqual({ width: 1080, height: 1920 })
    expect(outputSize(p, '720')).toEqual({ width: 720, height: 1280 })
    expect(buildPreset(p, { resolution: 'full', quality: 'high' })).toEqual({
      width: 1080,
      height: 1920,
      fps: 30,
      crf: 18,
      audioBitrateKbps: 192,
      container: 'mp4',
    })
    expect(buildPreset(p, { resolution: '720', quality: 'small' }).crf).toBe(26)
  })

  it('keeps other aspects even and never upscales', () => {
    const square = createProject({ name: 'x', aspect: '1:1' })
    expect(outputSize(square, '720')).toEqual({ width: 720, height: 720 })
    const tiny = fakeProject()
    tiny.settings = { ...tiny.settings, width: 541, height: 961 }
    expect(outputSize(tiny, '720')).toEqual({ width: 542, height: 962 })
  })

  it('makes a safe file name from the project name', () => {
    const p = fakeProject()
    p.name = 'My reel: take/2?'
    expect(defaultFileName(p)).toBe('My reel take 2.mp4')
    p.name = '  ...  '
    expect(defaultFileName(p)).toBe('Cutroom reel.mp4')
  })

  it('needs something on the timeline', () => {
    const p = fakeProject()
    expect(canExport(p)).toBe(true)
    p.tracks[0]!.clips = []
    expect(canExport(p)).toBe(false)
  })

  it('estimates time left once progress is meaningful', () => {
    const job: RenderJob = {
      id: 'j',
      projectId: 'p',
      outputPath: '/a.mp4',
      preset: buildPreset(fakeProject(), { resolution: 'full', quality: 'high' }),
      status: 'rendering-frames',
      progress: 0.25,
      startedAt: '2026-01-01T00:00:00.000Z',
    }
    expect(timeLeft(job, Date.parse('2026-01-01T00:00:20.000Z'))).toBeCloseTo(60)
    expect(timeLeft({ ...job, progress: 0.01 }, Date.parse('2026-01-01T00:00:20.000Z'))).toBeNull()
    expect(formatTimeLeft(60)).toBe('About 1 minute left')
    expect(formatTimeLeft(33)).toBe('About 35 seconds left')
    expect(formatTimeLeft(4)).toBe('A few seconds left')
  })
})
