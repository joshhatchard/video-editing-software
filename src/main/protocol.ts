import { protocol } from 'electron'
import { pathFromMediaUrl, serveFile } from './media/serve'

export { mediaUrl } from './media/serve'

/**
 * `media://local/<encoded absolute path>` lets the sandboxed renderer play local files.
 * Byte ranges are served by hand (fs streams + 206), because net.fetch on file:// URLs doesn't reliably honour
 * Range on every platform, and <video> needs it to seek. Only media file types are served. CORS is on so the
 * compositor can use `crossOrigin = 'anonymous'` media in a canvas and still read pixels back for export.
 */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'media',
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        bypassCSP: true,
        corsEnabled: true,
      },
    },
  ])
}

export function handleMediaProtocol(): void {
  protocol.handle('media', (request) =>
    serveFile(pathFromMediaUrl(request.url), request.headers.get('range'), request.method),
  )
}
