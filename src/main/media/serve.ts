import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname } from 'node:path'
import { Readable } from 'node:stream'

/** Only media files are served (originals, proxies, thumbnails, voiceovers), so a compromised page can't read arbitrary files. */
export const MIME_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo',
  '.gif': 'image/gif',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.bmp': 'image/bmp',
  '.heic': 'image/heic',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.aiff': 'audio/aiff',
  '.aif': 'audio/aiff',
  '.flac': 'audio/flac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
}

/**
 * The app page (file:// or the dev server) is a different origin from media://. CORS headers let it fetch() files
 * and draw <video crossOrigin="anonymous"> frames to a canvas without tainting it, which export needs to read pixels.
 */
export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Range',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges',
}

export type ByteRange = { start: number; end: number } // inclusive

/**
 * Parse a single `Range: bytes=...` header against a file size.
 * Returns null when there is no usable range (serve the whole file), 'unsatisfiable' for a 416.
 * Multi-range requests (rare; browsers don't send them for media) are answered with the whole file.
 */
export function parseRange(
  header: string | null | undefined,
  size: number,
): ByteRange | null | 'unsatisfiable' {
  if (!header) return null
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header)
  if (!m) return null
  const [, a = '', b = ''] = m
  if (a === '' && b === '') return null
  if (a === '') {
    // Suffix range: last N bytes.
    const n = Number(b)
    if (n === 0 || size === 0) return 'unsatisfiable'
    return { start: Math.max(0, size - n), end: size - 1 }
  }
  const start = Number(a)
  if (start >= size) return 'unsatisfiable'
  const end = b === '' ? size - 1 : Math.min(Number(b), size - 1)
  if (end < start) return 'unsatisfiable'
  return { start, end }
}

/** URL the renderer uses for a local file. Inverse of `pathFromMediaUrl`. */
export const mediaUrl = (absPath: string): string => `media://local/${encodeURIComponent(absPath)}`

/** `media://local/<encodeURIComponent(abs path)>` → abs path. */
export function pathFromMediaUrl(url: string): string {
  const u = new URL(url)
  return decodeURIComponent(u.pathname.replace(/^\/+/, ''))
}

/** Serve a local file as a fetch Response, honouring Range so <video> can seek. */
export async function serveFile(
  filePath: string,
  rangeHeader: string | null,
  method = 'GET',
): Promise<Response> {
  if (method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS })
  const type = MIME_TYPES[extname(filePath).toLowerCase()]
  if (!type) return new Response('Not a media file', { status: 403 })
  let size: number
  try {
    const st = await stat(filePath)
    if (!st.isFile()) throw new Error('not a file')
    size = st.size
  } catch {
    return new Response('Not found', { status: 404 })
  }
  const base = {
    ...CORS_HEADERS,
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-cache',
  }
  const range = parseRange(rangeHeader, size)
  if (range === 'unsatisfiable') {
    return new Response(null, { status: 416, headers: { ...base, 'Content-Range': `bytes */${size}` } })
  }
  const { start, end } = range ?? { start: 0, end: size - 1 }
  const length = size === 0 ? 0 : end - start + 1
  const headers = {
    ...base,
    'Content-Length': String(length),
    ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {}),
  }
  const body =
    method === 'HEAD' || length === 0
      ? null
      : (Readable.toWeb(createReadStream(filePath, { start, end })) as unknown as ReadableStream<Uint8Array>)
  return new Response(body, { status: range ? 206 : 200, headers })
}
