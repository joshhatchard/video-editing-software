import type { Project } from '../schema'
import { trackProblems } from './placement'
import { EPS, clipEnd } from './timeline'

/**
 * Everything that should always hold for a project the engine produced. Returns human-readable
 * problems; an empty list means the project is sound. Used by tests and handy for debugging a
 * project file that misbehaves.
 */
export function projectProblems(p: Project): string[] {
  const problems: string[] = []
  const media = new Map(p.media.map((m) => [m.id, m]))
  const clipTrack = new Map<string, string>()
  const clipById = new Map<string, Project['tracks'][number]['clips'][number]>()

  for (const t of p.tracks) {
    problems.push(...trackProblems(t, media))
    for (const c of t.clips) {
      if (clipTrack.has(c.id)) problems.push(`clip id ${c.id} is used twice`)
      clipTrack.set(c.id, t.id)
      clipById.set(c.id, c)
      if (c.start < -EPS) problems.push(`clip ${c.id} starts before 0`)
      for (const [prop, keys] of Object.entries(c.keyframes ?? {}))
        keys?.forEach((k, i) => {
          if (k.t > c.duration + 1e-3) problems.push(`clip ${c.id} has a ${prop} keyframe past its end`)
          if (i > 0 && k.t < keys[i - 1]!.t) problems.push(`clip ${c.id} ${prop} keyframes are out of order`)
        })
      if (c.type !== 'media') continue
      const asset = media.get(c.mediaId)
      if (!asset) {
        problems.push(`clip ${c.id} uses missing media ${c.mediaId}`)
        continue
      }
      if (asset.kind === 'audio' && t.kind === 'video')
        problems.push(`audio file ${asset.name} is on video track ${t.name}`)
    }
  }

  for (const tr of p.transitions) {
    const a = clipById.get(tr.fromClipId)
    const b = clipById.get(tr.toClipId)
    if (!a || !b) problems.push(`transition ${tr.id} points at a missing clip`)
    else if (clipTrack.get(a.id) !== clipTrack.get(b.id) || clipTrack.get(a.id) !== tr.trackId)
      problems.push(`transition ${tr.id} spans two tracks`)
    else if (Math.abs(clipEnd(a) - b.start) > 0.05)
      problems.push(`transition ${tr.id} clips are not adjacent`)
  }

  for (const cap of p.captions) {
    cap.cues.forEach((cue, i) => {
      if (cue.end <= cue.start) problems.push(`cue ${cue.id} has no length`)
      const prev = cap.cues[i - 1]
      if (prev && prev.end > cue.start + EPS) problems.push(`cue ${cue.id} overlaps ${prev.id}`)
      for (const w of cue.words)
        if (w.start < cue.start - EPS || w.end > cue.end + EPS || w.end < w.start)
          problems.push(`cue ${cue.id} has a word outside it`)
    })
  }
  return problems
}
