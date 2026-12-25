import { useEffect, useState } from 'react'
import { projectDuration } from '@shared/engine'
import type { MediaAsset } from '@shared/schema'
import { api } from '../../lib/api'
import { useEditor } from '../../store/editor'
import { useTimelineUi } from './uiState'

/**
 * Drives J/K/L. At 1x the editor's `playing` flag is used, so the preview's own clock and audio run as
 * normal. Reverse and fast speeds are scrubs: the timeline moves the playhead itself with playback paused.
 */
export function useShuttle(): void {
  const rate = useTimelineUi((s) => s.shuttleRate)
  const playing = useEditor((s) => s.playing)

  // Keep the shuttle in step with play/pause from anywhere else (transport buttons, menus).
  useEffect(() => {
    const ui = useTimelineUi.getState()
    if (playing && ui.shuttleRate !== 1) ui.setShuttleRate(1)
    if (!playing && ui.shuttleRate === 1) ui.setShuttleRate(0)
  }, [playing])

  useEffect(() => {
    if (rate === 0 || rate === 1) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000)
      last = now
      const s = useEditor.getState()
      const end = projectDuration(s.project)
      const t = s.time + dt * rate
      if (t <= 0 || t >= end) {
        s.setTime(Math.min(end, Math.max(0, t)))
        useTimelineUi.getState().setShuttleRate(0)
        return
      }
      s.setTime(t)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [rate])
}

const urlCache = new Map<string, Promise<string>>()

/** `media://` URL for a local file (thumbnail, proxy). Null until resolved or when there is no bridge (tests). */
export function useMediaUrl(path: string | undefined): string | null {
  const [url, setUrl] = useState<{ path: string; url: string } | null>(null)
  useEffect(() => {
    if (!path || !api?.media) return
    let live = true
    let p = urlCache.get(path)
    if (!p) {
      p = api.media.url(path)
      urlCache.set(path, p)
      p.catch(() => urlCache.delete(path))
    }
    p.then((u) => live && setUrl({ path, url: u })).catch(() => undefined)
    return () => {
      live = false
    }
  }, [path])
  return path && url?.path === path ? url.url : null
}

const peaksCache = new Map<string, Promise<number[]>>()

/** Waveform peaks (0..1, spread over the whole file) for an asset with sound. Null while loading. */
export function useWaveform(asset: MediaAsset | undefined): number[] | null {
  const key =
    asset && (asset.kind === 'audio' || asset.hasAudio) ? `${asset.id}|${asset.waveformPath ?? ''}` : null
  const [peaks, setPeaks] = useState<{ key: string; peaks: number[] } | null>(null)
  useEffect(() => {
    if (!key || !asset || !api?.media) return
    let live = true
    let p = peaksCache.get(key)
    if (!p) {
      p = api.media.waveform(asset)
      peaksCache.set(key, p)
      p.catch(() => peaksCache.delete(key))
    }
    p.then((v) => live && setPeaks({ key, peaks: v })).catch(() => undefined)
    return () => {
      live = false
    }
    // The key captures everything about the asset that changes the peaks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return key && peaks?.key === key ? peaks.peaks : null
}
