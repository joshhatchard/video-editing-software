import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, isAbsolute, join, normalize, sep } from 'node:path'
import { Readable } from 'node:stream'

/**
 * The hidden export window reads frames back from its canvas, which the browser forbids once a cross-origin
 * video has been drawn on it. So the window lives in its own session where ONE origin, `media://local`,
 * serves both the render page and the media files. This module decides what a URL in that session means.
 */
export const RENDER_ORIGIN = 'media://local'
export const renderPageUrl = `${RENDER_ORIGIN}/render.html`

export type RenderRoute = { kind: 'media'; path: string } | { kind: 'page'; path: string }

/**
 * Media URLs are `media://local/<encodeURIComponent(absolute path)>` (same as src/main/protocol.ts), so the
 * whole path is one segment that decodes to an absolute path. Anything else is a page asset (render.html,
 * ./assets/*.js, and in dev /@vite/client, /src/render/main.ts, …).
 */
export function routeRenderUrl(url: string): RenderRoute | null {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'media:' || u.host !== 'local') return null
  const raw = u.pathname.replace(/^\//, '')
  if (!raw.includes('/')) {
    let decoded: string
    try {
      decoded = decodeURIComponent(raw)
    } catch {
      return null
    }
    if (isAbsolute(decoded) || /^[A-Za-z]:[\\/]/.test(decoded)) return { kind: 'media', path: decoded }
  }
  return { kind: 'page', path: `/${raw}${u.search}` }
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
}
export const mimeFor = (p: string): string => MIME[extname(p).toLowerCase()] ?? 'application/octet-stream'

/** `bytes=a-b` → inclusive [start, end] within size, or null when absent/unsatisfiable. */
export function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  const m = header ? /^bytes=(\d*)-(\d*)$/.exec(header.trim()) : null
  if (!m || (m[1] === '' && m[2] === '') || size === 0) return null
  let start: number
  let end: number
  if (m[1] === '') {
    start = Math.max(0, size - Number(m[2]))
    end = size - 1
  } else {
    start = Number(m[1])
    end = m[2] === '' ? size - 1 : Math.min(size - 1, Number(m[2]))
  }
  if (start > end || start >= size) return null
  return { start, end }
}

/** Serves a local file with byte-range support (video seeking needs it). */
export async function serveFile(path: string, rangeHeader: string | null): Promise<Response> {
  let size: number
  try {
    const s = await stat(path)
    if (!s.isFile()) return new Response('Not found', { status: 404 })
    size = s.size
  } catch {
    return new Response('Not found', { status: 404 })
  }
  const type = mimeFor(path)
  const range = parseRange(rangeHeader, size)
  const body = (start: number, end: number): ReadableStream =>
    Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream
  if (range) {
    return new Response(body(range.start, range.end), {
      status: 206,
      headers: {
        'Content-Type': type,
        'Accept-Ranges': 'bytes',
        'Content-Length': String(range.end - range.start + 1),
        'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
      },
    })
  }
  return new Response(size ? body(0, size - 1) : '', {
    status: 200,
    headers: { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': String(size) },
  })
}

/** Resolves a page asset inside the built renderer folder, refusing anything outside it. */
export function pageFile(root: string, path: string): string | null {
  const clean = decodeURIComponent(path.split('?')[0] ?? '').replace(/^\/+/, '')
  const full = normalize(join(root, clean))
  const base = normalize(root.endsWith(sep) ? root : root + sep)
  return full.startsWith(base) ? full : null
}
