import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { mediaUrl, parseRange, pathFromMediaUrl, serveFile } from './serve'

describe('parseRange', () => {
  it('reads open, closed and suffix ranges', () => {
    expect(parseRange('bytes=0-', 100)).toEqual({ start: 0, end: 99 })
    expect(parseRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 })
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=-500', 100)).toEqual({ start: 0, end: 99 })
  })
  it('clamps an end past the file', () => {
    expect(parseRange('bytes=50-1000', 100)).toEqual({ start: 50, end: 99 })
  })
  it('flags ranges that start past the end', () => {
    expect(parseRange('bytes=100-', 100)).toBe('unsatisfiable')
    expect(parseRange('bytes=20-10', 100)).toBe('unsatisfiable')
    expect(parseRange('bytes=-0', 100)).toBe('unsatisfiable')
  })
  it('ignores missing, malformed and multi-range headers', () => {
    expect(parseRange(null, 100)).toBeNull()
    expect(parseRange('items=0-1', 100)).toBeNull()
    expect(parseRange('bytes=0-1,5-6', 100)).toBeNull()
    expect(parseRange('bytes=-', 100)).toBeNull()
  })
})

describe('media URLs', () => {
  it('round-trips paths with spaces, unicode and Windows drives', () => {
    for (const p of ['/Users/josh/My Clips/día 1 #2.mov', 'C:\\Users\\Josh\\Videos\\a?b.mp4']) {
      expect(pathFromMediaUrl(mediaUrl(p))).toBe(p)
    }
  })
})

describe('serveFile', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cutroom-serve-'))
  const file = join(dir, 'clip.mp4')
  writeFileSync(file, Buffer.from('0123456789'))

  it('serves the whole file with Accept-Ranges', async () => {
    const r = await serveFile(file, null)
    expect(r.status).toBe(200)
    expect(r.headers.get('accept-ranges')).toBe('bytes')
    expect(r.headers.get('content-type')).toBe('video/mp4')
    expect(r.headers.get('content-length')).toBe('10')
    expect(await r.text()).toBe('0123456789')
  })
  it('serves a byte range with 206', async () => {
    const r = await serveFile(file, 'bytes=2-5')
    expect(r.status).toBe(206)
    expect(r.headers.get('content-range')).toBe('bytes 2-5/10')
    expect(r.headers.get('content-length')).toBe('4')
    expect(await r.text()).toBe('2345')
  })
  it('answers 416 for a range past the end', async () => {
    const r = await serveFile(file, 'bytes=50-')
    expect(r.status).toBe(416)
    expect(r.headers.get('content-range')).toBe('bytes */10')
  })
  it('sends headers only for HEAD', async () => {
    const r = await serveFile(file, null, 'HEAD')
    expect(r.status).toBe(200)
    expect(r.headers.get('content-length')).toBe('10')
    expect(await r.text()).toBe('')
  })
  it('sends CORS headers and answers preflight', async () => {
    const r = await serveFile(file, 'bytes=0-1')
    expect(r.headers.get('access-control-allow-origin')).toBe('*')
    expect(r.headers.get('access-control-expose-headers')).toContain('Content-Range')
    const pre = await serveFile(file, null, 'OPTIONS')
    expect(pre.status).toBe(204)
    expect(pre.headers.get('access-control-allow-headers')).toContain('Range')
  })
  it('refuses non-media files and 404s missing ones', async () => {
    const secret = join(dir, 'secrets.txt')
    writeFileSync(secret, 'x')
    expect((await serveFile(secret, null)).status).toBe(403)
    expect((await serveFile(join(dir, 'gone.mp4'), null)).status).toBe(404)
  })
})
