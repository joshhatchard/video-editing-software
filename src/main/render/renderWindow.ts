import { BrowserWindow, net, session } from 'electron'
import { join } from 'node:path'
import type { Project } from '@shared/schema'
import type { FramePlan } from './ffmpegArgs'
import type { FrameProducer } from './job'
import { pageFile, RENDER_ORIGIN, renderPageUrl, routeRenderUrl, serveFile } from './renderProtocol'

/** Mirrors RenderMedia in src/renderer/src/render/domMediaLoader.ts. */
interface RenderMedia {
  kind: 'video' | 'image'
  url: string
  fallbackUrl?: string
}

const mediaUrlFor = (path: string): string => `${RENDER_ORIGIN}/${encodeURIComponent(path)}`

/** What the render window may load: only this project's media files. */
export function renderMediaFor(project: Project): {
  media: Record<string, RenderMedia>
  allowed: Set<string>
} {
  const media: Record<string, RenderMedia> = {}
  const allowed = new Set<string>()
  for (const m of project.media) {
    if (m.kind === 'audio') continue
    allowed.add(m.path)
    const entry: RenderMedia = { kind: m.kind, url: mediaUrlFor(m.path) }
    if (m.proxyPath && m.kind === 'video') {
      allowed.add(m.proxyPath)
      entry.fallbackUrl = mediaUrlFor(m.proxyPath)
    }
    media[m.id] = entry
  }
  return { media, allowed }
}

let partitionSeq = 0

/**
 * Opens a hidden window that draws frames with the shared drawFrame(). It runs in its own in-memory session
 * whose `media://local` origin serves the render page AND the project's media, so the canvas stays readable.
 * Frames come back as Uint8Array through executeJavaScript (no preload needed). ~25 ms per 1080x1920 frame.
 */
export async function openRenderWindow(
  project: Project,
  _plan: FramePlan,
  signal: AbortSignal,
): Promise<FrameProducer> {
  const { media, allowed } = renderMediaFor(project)
  const ses = session.fromPartition(`cutroom-render-${process.pid}-${++partitionSeq}`, { cache: false })
  const devUrl = process.env.ELECTRON_RENDERER_URL
  const rendererRoot = join(__dirname, '../renderer')

  ses.protocol.handle('media', async (request) => {
    const route = routeRenderUrl(request.url)
    if (!route) return new Response('Bad request', { status: 400 })
    if (route.kind === 'media') {
      if (!allowed.has(route.path)) return new Response('Forbidden', { status: 403 })
      return serveFile(route.path, request.headers.get('range'))
    }
    if (devUrl) return net.fetch(new URL(route.path, devUrl).toString())
    const file = pageFile(rendererRoot, route.path)
    if (!file) return new Response('Forbidden', { status: 403 })
    return serveFile(file, null)
  })
  // Nothing in the render window should ever reach the network.
  ses.webRequest.onBeforeRequest((details, cb) => {
    const u = details.url
    const ok =
      u.startsWith('media:') || u.startsWith('data:') || u.startsWith('blob:') || u.startsWith('devtools:')
    const dev = devUrl && (u.startsWith(devUrl) || u.startsWith(devUrl.replace(/^http/, 'ws')))
    cb({ cancel: !(ok || dev) })
  })

  const win = new BrowserWindow({
    show: false,
    width: 320,
    height: 320,
    paintWhenInitiallyHidden: true,
    webPreferences: {
      session: ses,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
      spellcheck: false,
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e) => e.preventDefault())

  let closed = false
  const close = async (): Promise<void> => {
    if (closed) return
    closed = true
    signal.removeEventListener('abort', onAbort)
    if (!win.isDestroyed()) win.destroy()
    ses.protocol.unhandle('media')
  }
  const onAbort = (): void => void close()
  signal.addEventListener('abort', onAbort, { once: true })

  const call = async <T>(js: string): Promise<T> => {
    if (closed || win.isDestroyed()) throw new Error('Render window closed')
    return (await win.webContents.executeJavaScript(js, false)) as T
  }

  try {
    await win.loadURL(renderPageUrl)
    await call(`window.cutroomRender.load(${JSON.stringify({ project, media })})`)
  } catch (err) {
    await close()
    throw new Error(`Could not start the export renderer: ${(err as Error).message}`, { cause: err })
  }

  return {
    async frame(_index, time) {
      const out = await call<Uint8Array>(`window.cutroomRender.frame(${JSON.stringify(time)})`)
      return out instanceof Uint8Array ? out : new Uint8Array(out as ArrayBufferLike)
    },
    close,
  }
}
