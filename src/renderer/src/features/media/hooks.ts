import { useCallback, useEffect, useState } from 'react'
import type { ApplyResult } from '@shared/engine'
import type { MediaAsset, MediaRole } from '@shared/schema'
import { api } from '../../lib/api'
import { useEditor } from '../../store/editor'
import { addAssets, filtersFor, placeAssetOps } from './mediaLogic'

/** media:// URL for a local file (thumbnails, previews). Undefined while loading or when there is no path. */
export function useMediaUrl(path: string | undefined): string | undefined {
  const [url, setUrl] = useState<{ path: string; url: string }>()
  useEffect(() => {
    if (!path) return
    let alive = true
    api.media.url(path).then(
      (u) => alive && setUrl({ path, url: u }),
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [path])
  return path && url?.path === path ? url.url : undefined
}

export const errorText = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  )

/** The first op that failed in an edit, as a sentence, or null when everything applied. */
export function applyError(result: ApplyResult): string | null {
  const bad = result.results.find((r) => !r.ok)
  return bad ? (bad.error ?? `Couldn't ${bad.op}`) : null
}

/** Import buttons + drops: probe through the media pipeline, then add the assets to the project as one undo step. */
export function useImportMedia() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const importPaths = useCallback(async (paths: string[], role: MediaRole): Promise<MediaAsset[]> => {
    if (!paths.length) return []
    setBusy(true)
    setError(null)
    try {
      const assets = await api.media.import(paths, role)
      const { project, replace } = useEditor.getState()
      const next = addAssets(project, assets)
      if (next.added.length)
        replace(
          next.project,
          next.added.length === 1 ? `Import ${next.added[0]!.name}` : `Import ${next.added.length} files`,
        )
      return next.added
    } catch (err) {
      setError(errorText(err))
      return []
    } finally {
      setBusy(false)
    }
  }, [])

  const pickAndImport = useCallback(
    async (role: MediaRole, title: string) => {
      try {
        const paths = await api.app.openFiles({ title, filters: filtersFor(role), multi: true })
        return await importPaths(paths, role)
      } catch (err) {
        setError(errorText(err))
        return []
      }
    },
    [importPaths],
  )

  return { busy, error, setError, importPaths, pickAndImport }
}

/** Put an asset at the playhead. Returns an error sentence, or null when it worked. */
export function placeAtPlayhead(asset: MediaAsset, label: string): string | null {
  const { apply, time } = useEditor.getState()
  return applyError(apply(placeAssetOps(asset, time), label))
}
