import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import ffprobeStatic from 'ffprobe-static'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeAsset, fakeMediaClip, fakeProject } from '@shared/engine/testing'
import type { ExportPreset, Project, RenderJob } from '@shared/schema'
import { createFfmpegRunner } from './ffmpeg'
import { runRender, type FrameProducer } from './job'

/**
 * Whole export pipeline with the real ffmpeg: generated tone + synthetic RGBA frames (standing in for the
 * render window) → MP4. Checks codecs, size, length and that the moov atom is at the front (+faststart).
 */
const ffmpeg = ffmpegStatic as unknown as string | null
const ffprobe = ffprobeStatic.path
const has = !!ffmpeg && existsSync(ffmpeg) && existsSync(ffprobe)

describe.skipIf(!has)('export pipeline with real ffmpeg', () => {
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'cutroom-export-'))
    const r = spawnSync(ffmpeg!, [
      '-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=3',
      join(dir, 'voice.wav'),
    ]) // prettier-ignore
    if (r.status !== 0) throw new Error(String(r.stderr))
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  function project(): Project {
    const p = fakeProject()
    p.settings = { ...p.settings, width: 90, height: 160, fps: 30 }
    p.media = [{ ...fakeAsset('med_v', 3), kind: 'audio', path: join(dir, 'voice.wav') }]
    p.tracks[0]!.clips = [fakeMediaClip({ id: 'c', mediaId: 'med_v', start: 0, duration: 2, sourceIn: 0 })]
    return p
  }

  const frames = (w: number, h: number): FrameProducer => ({
    frame: async (i) => {
      const buf = new Uint8Array(w * h * 4)
      for (let p = 0; p < w * h; p++) buf.set([(i * 8) % 256, 128, 255 - ((i * 8) % 256), 255], p * 4)
      return buf
    },
    close: async () => undefined,
  })

  it('writes a playable H.264/AAC MP4 with faststart', async () => {
    const preset: ExportPreset = {
      width: 180,
      height: 320,
      fps: 30,
      crf: 28,
      audioBitrateKbps: 128,
      container: 'mp4',
    }
    const out = join(dir, 'reel.mp4')
    const job: RenderJob = {
      id: 'job_e',
      projectId: 'p',
      outputPath: out,
      preset,
      status: 'queued',
      progress: 0,
    }
    const result = await runRender(
      job,
      project(),
      {
        runFfmpeg: createFfmpegRunner(ffmpeg!),
        openFrames: async (_p, plan) => frames(plan.sourceWidth, plan.sourceHeight),
        x264Preset: 'ultrafast',
        tempRoot: dir,
      },
      new AbortController().signal,
      () => undefined,
    )
    expect(result.error).toBeUndefined()
    expect(result.status).toBe('done')

    const probe = spawnSync(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', out], {
      encoding: 'utf8',
    })
    const info = JSON.parse(probe.stdout) as {
      streams: { codec_type: string; codec_name: string; width?: number; height?: number; pix_fmt?: string }[]
      format: { duration: string }
    }
    const v = info.streams.find((s) => s.codec_type === 'video')!
    const a = info.streams.find((s) => s.codec_type === 'audio')!
    expect(v).toMatchObject({ codec_name: 'h264', width: 180, height: 320, pix_fmt: 'yuv420p' })
    expect(a.codec_name).toBe('aac')
    expect(Number(info.format.duration)).toBeCloseTo(2, 0)

    const bytes = readFileSync(out)
    expect(bytes.indexOf('moov')).toBeGreaterThan(0)
    expect(bytes.indexOf('moov')).toBeLessThan(bytes.indexOf('mdat'))
  })

  it('cancelling kills ffmpeg and removes the partial file', async () => {
    const preset: ExportPreset = {
      width: 90,
      height: 160,
      fps: 30,
      crf: 28,
      audioBitrateKbps: 128,
      container: 'mp4',
    }
    const out = join(dir, 'cancel.mp4')
    const ctrl = new AbortController()
    const base = frames(90, 160)
    const result = await runRender(
      { id: 'job_c', projectId: 'p', outputPath: out, preset, status: 'queued', progress: 0 },
      project(),
      {
        runFfmpeg: createFfmpegRunner(ffmpeg!),
        openFrames: async () => ({
          ...base,
          frame: async (i, t) => {
            if (i === 10) ctrl.abort()
            return base.frame(i, t)
          },
        }),
        x264Preset: 'ultrafast',
        tempRoot: dir,
      },
      ctrl.signal,
      () => undefined,
    )
    expect(result.status).toBe('cancelled')
    expect(existsSync(out)).toBe(false)
    expect(existsSync(`${out}.part`)).toBe(false)
  })
})
