import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pageFile, parseRange, routeRenderUrl, serveFile } from './renderProtocol'

describe('routeRenderUrl', () => {
  it('treats one encoded absolute path as media', () => {
    expect(routeRenderUrl(`media://local/${encodeURIComponent('/Users/josh/clip one.mp4')}`)).toEqual({
      kind: 'media',
      path: '/Users/josh/clip one.mp4',
    })
    expect(routeRenderUrl(`media://local/${encodeURIComponent('C:\\Videos\\a.mp4')}`)).toEqual({
      kind: 'media',
      path: 'C:\\Videos\\a.mp4',
    })
  })

  it('treats everything else as a page asset', () => {
    expect(routeRenderUrl('media://local/render.html')).toEqual({ kind: 'page', path: '/render.html' })
    expect(routeRenderUrl('media://local/assets/render-1.js')).toEqual({
      kind: 'page',
      path: '/assets/render-1.js',
    })
    expect(routeRenderUrl('media://local/@vite/client?t=1')).toEqual({
      kind: 'page',
      path: '/@vite/client?t=1',
    })
  })

  it('rejects other schemes and hosts', () => {
    expect(routeRenderUrl('https://example.com/x')).toBeNull()
    expect(routeRenderUrl('media://other/x')).toBeNull()
  })
})

describe('parseRange', () => {
  it('handles open, closed and suffix ranges', () => {
    expect(parseRange('bytes=0-', 100)).toEqual({ start: 0, end: 99 })
    expect(parseRange('bytes=10-19', 100)).toEqual({ start: 10, end: 19 })
    expect(parseRange('bytes=90-500', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=-10', 100)).toEqual({ start: 90, end: 99 })
    expect(parseRange('bytes=200-', 100)).toBeNull()
    expect(parseRange(null, 100)).toBeNull()
  })
})

describe('pageFile', () => {
  it('stays inside the renderer folder', () => {
    expect(pageFile('/app/out/renderer', '/assets/a.js')).toBe(join('/app/out/renderer', 'assets/a.js'))
    expect(pageFile('/app/out/renderer', '/../main/index.js')).toBeNull()
    expect(pageFile('/app/out/renderer', '/%2E%2E/main/index.js')).toBeNull()
  })
})

describe('serveFile', () => {
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'cutroom-proto-'))
    writeFileSync(join(dir, 'a.mp4'), '0123456789')
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  it('serves the whole file or a byte range', async () => {
    const all = await serveFile(join(dir, 'a.mp4'), null)
    expect(all.status).toBe(200)
    expect(all.headers.get('content-type')).toBe('video/mp4')
    expect(await all.text()).toBe('0123456789')

    const part = await serveFile(join(dir, 'a.mp4'), 'bytes=2-5')
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe('bytes 2-5/10')
    expect(await part.text()).toBe('2345')
  })

  it('404s for a missing file', async () => {
    expect((await serveFile(join(dir, 'nope.mp4'), null)).status).toBe(404)
  })
})
