import { describe, expect, it } from 'vitest'
import { parseProbe, parseRate, rotationOf, type FfprobeJson } from './probe'

const phoneVideo = (extra: Partial<NonNullable<FfprobeJson['streams']>[number]> = {}): FfprobeJson => ({
  format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '12.512', size: '1000' },
  streams: [
    {
      codec_type: 'video',
      codec_name: 'hevc',
      width: 1920,
      height: 1080,
      avg_frame_rate: '30000/1001',
      ...extra,
    },
    { codec_type: 'audio', codec_name: 'aac' },
  ],
})

describe('parseRate', () => {
  it('parses fractions and integers', () => {
    expect(parseRate('30000/1001')).toBe(29.97)
    expect(parseRate('25/1')).toBe(25)
    expect(parseRate('60')).toBe(60)
  })
  it('rejects empty and silly rates', () => {
    expect(parseRate('0/0')).toBeUndefined()
    expect(parseRate(undefined)).toBeUndefined()
    expect(parseRate('90000/1')).toBeUndefined()
  })
})

describe('rotationOf', () => {
  it('reads the old rotate tag (clockwise)', () => {
    expect(rotationOf({ tags: { rotate: '90' } })).toBe(90)
    expect(rotationOf({ tags: { rotate: '270' } })).toBe(270)
  })
  it('reads display-matrix side data (counter-clockwise)', () => {
    expect(rotationOf({ side_data_list: [{ side_data_type: 'Display Matrix', rotation: -90 }] })).toBe(90)
    expect(rotationOf({ side_data_list: [{ rotation: 90 }] })).toBe(270)
    expect(rotationOf({ side_data_list: [{ rotation: 180 }] })).toBe(180)
  })
  it('defaults to 0', () => {
    expect(rotationOf({})).toBe(0)
  })
})

describe('parseProbe', () => {
  it('reads a landscape video', () => {
    const r = parseProbe(phoneVideo(), '/clips/a.mov')
    expect(r).toMatchObject({
      kind: 'video',
      duration: 12.512,
      width: 1920,
      height: 1080,
      fps: 29.97,
      hasAudio: true,
      sizeBytes: 1000,
      videoCodec: 'hevc',
      audioCodec: 'aac',
      rotation: 0,
    })
  })
  it('swaps width and height for portrait phone footage stored rotated', () => {
    const r = parseProbe(phoneVideo({ side_data_list: [{ rotation: -90 }] }), '/clips/a.mov')
    expect([r.width, r.height, r.rotation]).toEqual([1080, 1920, 90])
  })
  it('prefers the size passed in from stat', () => {
    expect(parseProbe(phoneVideo(), '/a.mp4', 42).sizeBytes).toBe(42)
  })
  it('treats an mp3 with cover art as audio', () => {
    const r = parseProbe(
      {
        format: { format_name: 'mp3', duration: '180.0' },
        streams: [
          { codec_type: 'audio', codec_name: 'mp3' },
          {
            codec_type: 'video',
            codec_name: 'mjpeg',
            width: 500,
            height: 500,
            disposition: { attached_pic: 1 },
          },
        ],
      },
      '/music/song.mp3',
    )
    expect(r).toMatchObject({
      kind: 'audio',
      duration: 180,
      hasAudio: true,
      width: undefined,
      fps: undefined,
    })
  })
  it('reads images with zero duration', () => {
    const r = parseProbe(
      {
        format: { format_name: 'png_pipe', duration: '0.04' },
        streams: [
          { codec_type: 'video', codec_name: 'png', width: 800, height: 600, avg_frame_rate: '25/1' },
        ],
      },
      '/memes/cat.png',
    )
    expect(r).toMatchObject({
      kind: 'image',
      duration: 0,
      width: 800,
      height: 600,
      hasAudio: false,
      fps: undefined,
    })
  })
  it('treats a GIF as video (it moves)', () => {
    const r = parseProbe(
      {
        format: { format_name: 'gif', duration: '2.0' },
        streams: [
          { codec_type: 'video', codec_name: 'gif', width: 300, height: 300, avg_frame_rate: '10/1' },
        ],
      },
      '/memes/wow.gif',
    )
    expect(r.kind).toBe('video')
  })
  it('falls back to stream duration', () => {
    const json = phoneVideo({ duration: '3.5' })
    delete json.format!.duration
    expect(parseProbe(json, '/a.mp4').duration).toBe(3.5)
  })
  it('rejects text files that ffprobe reads as ANSI art', () => {
    const tty: FfprobeJson = {
      format: { format_name: 'tty', duration: '0.1' },
      streams: [{ codec_type: 'video', codec_name: 'ansi', width: 640, height: 400 }],
    }
    expect(() => parseProbe(tty, '/notes.txt')).toThrow(/Text file/)
  })
  it('throws for files with no usable streams', () => {
    expect(() => parseProbe({ streams: [{ codec_type: 'data' }] }, '/a.bin')).toThrow(
      /No video, audio or image/,
    )
  })
})
