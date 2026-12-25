import type { MediaHandle, MediaLoader } from './seekingFrameSource'

/** What the render window gets for each media asset (built in main, see src/main/render/renderWindow.ts). */
export interface RenderMedia {
  kind: 'video' | 'image'
  url: string
  /** The 720p proxy, used if the original won't decode here (e.g. HEVC on some Windows machines). */
  fallbackUrl?: string
}

const TIMEOUT_MS = 15_000

function waitFor(el: HTMLMediaElement | HTMLImageElement, ok: string, what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(new Error(`Timed out ${what}`)), TIMEOUT_MS)
    const onOk = (): void => done()
    const onErr = (): void => done(new Error(`Could not ${what}`))
    function done(err?: Error): void {
      clearTimeout(timer)
      el.removeEventListener(ok, onOk)
      el.removeEventListener('error', onErr)
      if (err) reject(err)
      else resolve()
    }
    el.addEventListener(ok, onOk)
    el.addEventListener('error', onErr)
  })
}

async function openVideo(m: RenderMedia, doc: Document): Promise<MediaHandle> {
  const el = doc.createElement('video')
  el.muted = true
  el.preload = 'auto'
  el.playsInline = true
  const load = async (url: string): Promise<void> => {
    const ready = waitFor(el, 'loadeddata', 'load video')
    el.src = url
    await ready
  }
  try {
    await load(m.url)
  } catch (err) {
    if (!m.fallbackUrl) throw err
    await load(m.fallbackUrl)
  }
  let time = Number.NaN
  return {
    image: el,
    get time() {
      return time
    },
    async seek(t) {
      // Aim just inside the frame so a time exactly on a frame boundary never lands on the previous frame.
      const target = Math.min(t + 0.001, Math.max(0, (el.duration || Infinity) - 0.001))
      const seeked = waitFor(el, 'seeked', 'seek video')
      el.currentTime = target
      await seeked
      time = t
    },
    dispose() {
      el.removeAttribute('src')
      el.load()
    },
  }
}

async function openImage(m: RenderMedia, doc: Document): Promise<MediaHandle> {
  const el = doc.createElement('img')
  const ready = waitFor(el, 'load', 'load image')
  el.src = m.url
  await ready
  return {
    image: el,
    time: 0,
    seek: async () => undefined,
    dispose: () => el.removeAttribute('src'),
  }
}

export function createDomMediaLoader(
  media: Record<string, RenderMedia>,
  doc: Document = document,
): MediaLoader {
  return {
    open(mediaId) {
      const m = media[mediaId]
      if (!m) return Promise.reject(new Error(`No media ${mediaId} in this export`))
      return m.kind === 'image' ? openImage(m, doc) : openVideo(m, doc)
    },
  }
}
