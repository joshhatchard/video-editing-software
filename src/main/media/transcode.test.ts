import { describe, expect, it } from 'vitest'
import type { ProbeDetails } from './probe'
import { proxyArgs, proxyReason, thumbnailArgs, thumbnailTime } from './transcode'

const video = (over: Partial<ProbeDetails['result']> = {}, pixFmt = 'yuv420p'): ProbeDetails => ({
  result: {
    kind: 'video',
    duration: 10,
    width: 1080,
    height: 1920,
    fps: 30,
    hasAudio: true,
    videoCodec: 'h264',
    ...over,
  },
  pixFmt,
  formatName: 'mov,mp4',
})

describe('proxyReason', () => {
  it('needs no proxy for 1080p H.264 mp4', () => {
    expect(proxyReason(video(), '/a.mp4')).toBeNull()
    expect(proxyReason(video({ videoCodec: 'vp9' }), '/a.webm')).toBeNull()
  })
  it('makes a proxy for HEVC (iPhone default)', () => {
    expect(proxyReason(video({ videoCodec: 'hevc' }), '/a.mov')).toMatch(/hevc/)
  })
  it('makes a proxy for 4K', () => {
    expect(proxyReason(video({ width: 2160, height: 3840 }), '/a.mp4')).toMatch(/3840/)
  })
  it('makes a proxy for containers Chromium may not play', () => {
    expect(proxyReason(video(), '/a.mkv')).toMatch(/container/)
  })
  it('makes a proxy for 10-bit or 4:2:2 video', () => {
    expect(proxyReason(video({}, 'yuv420p10le'), '/a.mp4')).toMatch(/pixel format/)
    expect(proxyReason(video({}, 'yuvj420p'), '/a.mp4')).toBeNull()
  })
  it('never proxies audio or images', () => {
    expect(proxyReason(video({ kind: 'audio', videoCodec: undefined }), '/a.wav')).toBeNull()
    expect(proxyReason(video({ kind: 'image', videoCodec: 'png' }), '/a.png')).toBeNull()
  })
})

describe('proxyArgs', () => {
  it('encodes H.264 with short GOPs and faststart', () => {
    const a = proxyArgs('/in.mov', '/out.mp4', true)
    expect(a).toContain('libx264')
    expect(a[a.indexOf('-g') + 1]).toBe('15')
    expect(a).toContain('+faststart')
    expect(a.at(-1)).toBe('/out.mp4')
    expect(a[a.indexOf('-i') + 1]).toBe('/in.mov')
  })
  it('drops audio when there is none', () => {
    const a = proxyArgs('/in.mov', '/out.mp4', false)
    expect(a).toContain('-an')
    expect(a).not.toContain('aac')
  })
})

describe('thumbnails', () => {
  it('picks 1 s in, or 10 % of a short clip', () => {
    expect(thumbnailTime(30)).toBe(1)
    expect(thumbnailTime(2)).toBeCloseTo(0.2)
    expect(thumbnailTime(0)).toBe(0)
  })
  it('only seeks when the time is positive', () => {
    expect(thumbnailArgs('/a', '/t.jpg', 0)).not.toContain('-ss')
    expect(thumbnailArgs('/a', '/t.jpg', 1)).toContain('-ss')
  })
})
