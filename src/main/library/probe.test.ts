import { describe, expect, it } from 'vitest'
import { parseFfprobe } from './probe'

describe('parseFfprobe', () => {
  it('reads a phone video with audio', () => {
    const p = parseFfprobe({
      streams: [
        { codec_type: 'video', codec_name: 'h264', width: 1080, height: 1920, avg_frame_rate: '30000/1001' },
        { codec_type: 'audio', codec_name: 'aac' },
      ],
      format: { duration: '12.5', size: '1048576', format_name: 'mov,mp4,m4a,3gp,3g2,mj2' },
    })
    expect(p).toEqual({
      kind: 'video',
      duration: 12.5,
      width: 1080,
      height: 1920,
      fps: 29.97,
      hasAudio: true,
      sizeBytes: 1048576,
    })
  })
  it('treats an mp3 with album art as audio', () => {
    const p = parseFfprobe({
      streams: [
        { codec_type: 'audio', codec_name: 'mp3' },
        { codec_type: 'video', codec_name: 'mjpeg', disposition: { attached_pic: 1 } },
      ],
      format: { duration: '3.2', format_name: 'mp3' },
    })
    expect(p.kind).toBe('audio')
    expect(p.duration).toBe(3.2)
    expect(p.width).toBeUndefined()
  })
  it('treats a png as a still image with no duration', () => {
    const p = parseFfprobe({
      streams: [{ codec_type: 'video', codec_name: 'png', width: 500, height: 500, avg_frame_rate: '25/1' }],
      format: { format_name: 'png_pipe' },
    })
    expect(p).toMatchObject({ kind: 'image', duration: 0, hasAudio: false, fps: undefined })
  })
  it('keeps an animated gif as video', () => {
    const p = parseFfprobe({
      streams: [{ codec_type: 'video', codec_name: 'gif', width: 480, height: 270, avg_frame_rate: '10/1' }],
      format: { duration: '2.4', format_name: 'gif' },
    })
    expect(p).toMatchObject({ kind: 'video', duration: 2.4, fps: 10, hasAudio: false })
  })
  it('survives missing fields', () => {
    expect(parseFfprobe({})).toMatchObject({ kind: 'image', duration: 0, hasAudio: false })
  })
})

describe('real ffprobe + ffmpeg on a generated clip', async () => {
  const { existsSync } = await import('node:fs')
  const { mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { execFileSync } = await import('node:child_process')
  const ffmpeg = (await import('ffmpeg-static')).default as unknown as string | null
  const ffprobe = (await import('ffprobe-static')).default.path
  const { makeFfprobe, makeFfmpegThumbnail } = await import('./probe')
  const ok = !!ffmpeg && existsSync(ffmpeg) && existsSync(ffprobe)

  it.skipIf(!ok)(
    'probes and thumbnails a 1 s test pattern with a tone',
    async () => {
      const dir = await mkdtemp(join(tmpdir(), 'cutroom-probe-'))
      try {
        const clip = join(dir, 'pattern.mp4')
        execFileSync(ffmpeg!, [
          '-v',
          'error',
          '-y',
          '-f',
          'lavfi',
          '-i',
          'testsrc=duration=1:size=64x96:rate=10',
          '-f',
          'lavfi',
          '-i',
          'sine=frequency=440:duration=1',
          '-shortest',
          '-pix_fmt',
          'yuv420p',
          clip,
        ])
        const probe = await makeFfprobe(ffprobe)(clip)
        expect(probe).toMatchObject({ kind: 'video', width: 64, height: 96, fps: 10, hasAudio: true })
        expect(probe.duration).toBeGreaterThan(0.9)
        const thumb = join(dir, 'thumb.jpg')
        await makeFfmpegThumbnail(ffmpeg!)(clip, thumb, probe)
        expect(existsSync(thumb)).toBe(true)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    },
    30_000,
  )
})
