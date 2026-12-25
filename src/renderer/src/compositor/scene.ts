import type { Clip, MediaAsset, MediaClip, Project, TextClip, Track, Transition } from '@shared/schema'
import { EPS, clipEnd, clipsAt, timelineToSource } from '@shared/engine'
import { clamp } from './math'

/** What one track contributes to the frame at a given time. */
export type Layer =
  | { kind: 'media'; track: Track; clip: MediaClip }
  | { kind: 'text'; track: Track; clip: TextClip }
  | {
      kind: 'transition'
      track: Track
      transition: Transition
      from: MediaClip
      to: MediaClip
      progress: number
    }

export interface TransitionWindow {
  transition: Transition
  from: MediaClip
  to: MediaClip
  start: number
  end: number
}

/**
 * Where a transition sits on the timeline. Per the schema it is centred on the cut: it starts `duration/2`
 * before `from` ends and finishes `duration/2` after `to` starts. Returns null when the clips are missing,
 * not media, out of order, or separated by a gap longer than the transition itself.
 */
export function transitionWindow(track: Track, tr: Transition): TransitionWindow | null {
  if (tr.trackId !== track.id) return null
  const from = track.clips.find((c) => c.id === tr.fromClipId)
  const to = track.clips.find((c) => c.id === tr.toClipId)
  if (!from || !to || from.type !== 'media' || to.type !== 'media') return null
  const gap = to.start - clipEnd(from)
  if (gap < -EPS || gap > tr.duration + EPS) return null
  const half = tr.duration / 2
  return { transition: tr, from, to, start: clipEnd(from) - half, end: to.start + half }
}

/** The transition window on `track` that covers `time`, if any (the earliest-starting one wins). */
export function activeTransition(project: Project, track: Track, time: number): TransitionWindow | null {
  let best: TransitionWindow | null = null
  for (const tr of project.transitions) {
    const w = transitionWindow(track, tr)
    if (!w || time < w.start - EPS || time >= w.end - EPS) continue
    if (!best || w.start < best.start) best = w
  }
  return best
}

const isVisualTrack = (t: Track): boolean => t.kind !== 'audio' && !t.hidden

/** Layers bottom-to-top (tracks later in `project.tracks` draw on top). Audio tracks and hidden tracks draw nothing. */
export function resolveLayers(project: Project, time: number): Layer[] {
  const layers: Layer[] = []
  for (const track of project.tracks) {
    if (!isVisualTrack(track)) continue
    const tw = activeTransition(project, track, time)
    if (tw) {
      const progress = clamp((time - tw.start) / Math.max(tw.end - tw.start, EPS))
      layers.push({
        kind: 'transition',
        track,
        transition: tw.transition,
        from: tw.from,
        to: tw.to,
        progress,
      })
      continue
    }
    for (const clip of clipsAt(track, time)) layers.push(layerFor(track, clip))
  }
  return layers
}

function layerFor(track: Track, clip: Clip): Layer {
  return clip.type === 'media' ? { kind: 'media', track, clip } : { kind: 'text', track, clip }
}

/**
 * Source time to show for a media clip at timeline `time`. Times past either end of the clip (inside a
 * transition window) use the file's handles, clamped to the file, so a crossfade keeps both clips moving.
 */
export function mediaSourceTime(clip: MediaClip, time: number, asset?: MediaAsset): number {
  if (asset?.kind === 'image') return 0
  const t = timelineToSource(clip, time)
  const max = asset && asset.duration > 0 ? Math.max(0, asset.duration - 1e-3) : Number.POSITIVE_INFINITY
  return clamp(t, 0, max)
}

export function assetMap(project: Project): Map<string, MediaAsset> {
  return new Map(project.media.map((m) => [m.id, m]))
}

export interface FrameRequest {
  mediaId: string
  sourceTime: number
  /** Source seconds per timeline second (the clip's speed); preview plays the element at this rate. */
  rate: number
}

/**
 * The frames `drawFrame` will ask for at `time`. Export awaits `frames.prepare(frameRequests(p, t))` before each
 * frame; preview uses it to seek/prefetch. Audio-only assets are skipped.
 */
export function frameRequests(project: Project, time: number): FrameRequest[] {
  const assets = assetMap(project)
  const out: FrameRequest[] = []
  const add = (clip: MediaClip) => {
    const asset = assets.get(clip.mediaId)
    if (!asset || asset.kind === 'audio') return
    out.push({ mediaId: clip.mediaId, sourceTime: mediaSourceTime(clip, time, asset), rate: clip.speed })
  }
  for (const layer of resolveLayers(project, time)) {
    if (layer.kind === 'media') add(layer.clip)
    else if (layer.kind === 'transition') {
      add(layer.from)
      add(layer.to)
    }
  }
  return out
}
