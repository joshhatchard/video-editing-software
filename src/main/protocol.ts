import { net, protocol } from 'electron'
import { pathToFileURL } from 'node:url'

/**
 * `media://local/<encoded absolute path>` lets the sandboxed renderer play local files.
 * TODO(WS4 media): verify Range requests work for seeking in <video> on macOS and Windows; if not, serve byte ranges with fs.createReadStream.
 */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'media',
      privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true },
    },
  ])
}

export function handleMediaProtocol(): void {
  protocol.handle('media', (request) => {
    const url = new URL(request.url)
    const filePath = decodeURIComponent(url.pathname.replace(/^\//, ''))
    return net.fetch(pathToFileURL(filePath).toString(), { headers: request.headers })
  })
}

export const mediaUrl = (absPath: string): string => `media://local/${encodeURIComponent(absPath)}`
