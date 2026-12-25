/// <reference lib="dom" />
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import ffprobeStatic from 'ffprobe-static'
import { _electron as electron, expect, test } from '@playwright/test'
import type { ExportPreset, MediaAsset, Project, RenderJob } from '../../src/shared/schema'

/** WS7: export a 5 s clip we generate here through the real app (hidden render window + ffmpeg). */
test('exports a 5 s reel to a 1080x1920 H.264/AAC MP4', async () => {
  test.setTimeout(120_000)
  const dir = mkdtempSync(join(tmpdir(), 'cutroom-e2e-export-'))
  const ffmpeg = ffmpegStatic as unknown as string
  const clip = join(dir, 'footage.mp4')
  const gen = spawnSync(ffmpeg, [
    '-y', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=540x960:rate=30:duration=6',
    '-f', 'lavfi', '-i', 'sine=frequency=330:duration=6',
    '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', clip,
  ]) // prettier-ignore
  expect(gen.status, String(gen.stderr)).toBe(0)

  const app = await electron.launch({
    args: ['.', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: { ...process.env, CUTROOM_AI: 'mock' },
  })
  try {
    const win = await app.firstWindow()
    const out = join(dir, 'reel.mp4')
    const preset: ExportPreset = {
      width: 1080,
      height: 1920,
      fps: 30,
      crf: 28,
      audioBitrateKbps: 128,
      container: 'mp4',
    }
    const asset: MediaAsset = {
      id: 'med_e2e',
      kind: 'video',
      role: 'footage',
      path: clip,
      name: 'footage.mp4',
      duration: 6,
      width: 540,
      height: 960,
      fps: 30,
      hasAudio: true,
      addedAt: new Date().toISOString(),
    }
    const jobDone = win.evaluate(
      async ({ asset, out, preset }) => {
        const project: Project = await window.api.project.create({ name: 'Export E2E', aspect: '9:16' })
        project.media.push(asset)
        project.tracks[0]!.clips.push({
          type: 'media',
          id: 'clip_e2e',
          mediaId: asset.id,
          start: 0,
          duration: 5,
          sourceIn: 0.5,
          speed: 1,
          volume: 1,
          fadeIn: 0,
          fadeOut: 0,
          fit: 'cover',
          transform: { x: 0.5, y: 0.5, scale: 1, rotation: 0, opacity: 1 },
          effects: [],
          ducking: false,
        } as Project['tracks'][number]['clips'][number])
        return new Promise<RenderJob>((resolve) => {
          const off = window.api.on.renderProgress((j) => {
            if (j.status === 'done' || j.status === 'failed' || j.status === 'cancelled') {
              off()
              resolve(j)
            }
          })
          void window.api.render.start(project, out, preset)
        })
      },
      { asset, out, preset },
    )

    // While it renders: the hidden export window has every bundled font loaded before drawing.
    let renderPage = app.windows().find((w) => w.url().endsWith('/render.html'))
    for (let i = 0; !renderPage && i < 100; i++) {
      await new Promise((r) => setTimeout(r, 100))
      renderPage = app.windows().find((w) => w.url().endsWith('/render.html'))
    }
    expect(renderPage, 'render window').toBeDefined()
    await renderPage!.waitForFunction(() => document.documentElement.dataset.fontsReady === 'true')
    const missing = await renderPage!.evaluate(() =>
      [
        '400 64px "Inter"',
        '800 64px "Inter"',
        '400 64px "Anton"',
        '400 64px "Bebas Neue"',
        '700 64px "Montserrat"',
      ].filter((f) => !document.fonts.check(f)),
    )
    expect(missing).toEqual([])

    const job = await jobDone
    expect(job.error).toBeUndefined()
    expect(job.status).toBe('done')

    const probe = spawnSync(
      ffprobeStatic.path,
      ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', out],
      {
        encoding: 'utf8',
      },
    )
    const info = JSON.parse(probe.stdout) as {
      streams: { codec_type: string; codec_name: string; width?: number; height?: number }[]
      format: { duration: string }
    }
    expect(info.streams.find((s) => s.codec_type === 'video')).toMatchObject({
      codec_name: 'h264',
      width: 1080,
      height: 1920,
    })
    expect(info.streams.find((s) => s.codec_type === 'audio')?.codec_name).toBe('aac')
    expect(Number(info.format.duration)).toBeCloseTo(5, 0)

    // The footage itself made it into the frames (drawFrame painted the video, not just the background).
    const stats = spawnSync(
      ffmpeg,
      [
        '-hide_banner',
        '-ss',
        '2',
        '-i',
        out,
        '-frames:v',
        '1',
        '-vf',
        'signalstats,metadata=print',
        '-f',
        'null',
        '-',
      ],
      { encoding: 'utf8' },
    )
    const yavg = Number(/lavfi\.signalstats\.YAVG=([\d.]+)/.exec(stats.stderr)?.[1])
    expect(yavg).toBeGreaterThan(40)
  } finally {
    await app.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
