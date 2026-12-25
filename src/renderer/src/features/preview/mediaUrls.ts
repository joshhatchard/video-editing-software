import type { MediaAsset } from '@shared/schema'

/**
 * Resolves playable URLs for assets through `api.media.url` (the `media://` protocol) and caches them, so the
 * frame source and mixer can ask synchronously. Preview prefers the proxy file when the pipeline made one.
 * `urlFor` returns undefined until the URL arrives, then `onResolved` fires so callers can retry.
 */
export class MediaUrlCache {
  private urls = new Map<string, string>()
  private pending = new Set<string>()

  constructor(
    private resolve: (path: string) => Promise<string>,
    private onResolved: () => void,
  ) {}

  urlFor = (asset: MediaAsset): string | undefined => {
    const path = asset.proxyPath ?? asset.path
    const hit = this.urls.get(path)
    if (hit) return hit
    if (!this.pending.has(path)) {
      this.pending.add(path)
      this.resolve(path)
        .catch(() => fallbackMediaUrl(path))
        .then((url) => {
          this.urls.set(path, url)
          this.pending.delete(path)
          this.onResolved()
        })
    }
    return undefined
  }
}

/** Same shape main's protocol serves (`media://local/<encoded path>`), used if the IPC call fails. */
export const fallbackMediaUrl = (path: string): string => `media://local/${encodeURIComponent(path)}`
