import { clipEnd, EPS, timelineToSource } from '@shared/engine'
import type { MediaAsset, Project } from '@shared/schema'

export interface FrameRequest {
  mediaId: string
  sourceTime: number
}

/**
 * Which media frames drawFrame() will need at timeline time `t`: every media clip on a visible video track that
 * is on screen, including the extra half-transition each side of a cut where a transition overlaps two clips
 * (see Transition in src/shared/schema/project.ts). The export frame source seeks these before each frame.
 */
export function frameRequests(project: Project, t: number): FrameRequest[] {
  const assets = new Map<string, MediaAsset>(project.media.map((m) => [m.id, m]))
  const before = new Map<string, number>()
  const after = new Map<string, number>()
  for (const tr of project.transitions) {
    const half = tr.duration / 2
    after.set(tr.fromClipId, Math.max(after.get(tr.fromClipId) ?? 0, half))
    before.set(tr.toClipId, Math.max(before.get(tr.toClipId) ?? 0, half))
  }

  const out: FrameRequest[] = []
  for (const track of project.tracks) {
    if (track.kind !== 'video' || track.hidden) continue
    for (const clip of track.clips) {
      if (clip.type !== 'media') continue
      const asset = assets.get(clip.mediaId)
      if (!asset || asset.kind === 'audio') continue
      const lo = clip.start - (before.get(clip.id) ?? 0)
      const hi = clipEnd(clip) + (after.get(clip.id) ?? 0)
      if (t < lo - EPS || t >= hi - EPS) continue
      if (asset.kind === 'image') {
        out.push({ mediaId: asset.id, sourceTime: 0 })
        continue
      }
      const last = asset.duration > 0 ? Math.max(0, asset.duration - 0.001) : Infinity
      out.push({ mediaId: asset.id, sourceTime: Math.min(last, Math.max(0, timelineToSource(clip, t))) })
    }
  }
  return out
}
