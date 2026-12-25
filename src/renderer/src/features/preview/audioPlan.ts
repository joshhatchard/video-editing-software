import type { Project } from '@shared/schema'
import { EPS, clipEnd, timelineToSource } from '@shared/engine'
import { clamp } from '../../compositor/math'

/** How much other audio drops while a clip marked `ducking` plays (preview only; export does real ducking). */
export const DUCK_GAIN = 0.3

export interface AudioVoice {
  clipId: string
  mediaId: string
  sourceTime: number
  rate: number
  /** Linear gain after clip volume, track volume, fades and ducking. May exceed 1 (preview clamps). */
  gain: number
}

/** Linear fade-in/out envelope at `local` seconds into a clip of `duration` seconds. */
export function fadeGain(local: number, duration: number, fadeIn: number, fadeOut: number): number {
  let g = 1
  if (fadeIn > 0) g *= clamp(local / fadeIn)
  if (fadeOut > 0) g *= clamp((duration - local) / fadeOut)
  return g
}

/**
 * Everything audible at timeline `time`: media clips whose asset has sound, on tracks that aren't muted.
 * Includes video clips on visual tracks (talking-head audio) and audio tracks (music, voiceover).
 */
export function audibleVoices(project: Project, time: number): AudioVoice[] {
  const assets = new Map(project.media.map((m) => [m.id, m]))
  const voices: (AudioVoice & { ducking: boolean })[] = []
  for (const track of project.tracks) {
    if (track.muted) continue
    for (const clip of track.clips) {
      if (clip.type !== 'media') continue
      if (time < clip.start - EPS || time >= clipEnd(clip) - EPS) continue
      const asset = assets.get(clip.mediaId)
      if (!asset || asset.kind === 'image' || (!asset.hasAudio && asset.kind !== 'audio')) continue
      const local = time - clip.start
      const gain = clip.volume * track.volume * fadeGain(local, clip.duration, clip.fadeIn, clip.fadeOut)
      voices.push({
        clipId: clip.id,
        mediaId: clip.mediaId,
        sourceTime: timelineToSource(clip, time),
        rate: clip.speed,
        gain,
        ducking: clip.ducking,
      })
    }
  }
  const ducked = voices.some((v) => v.ducking)
  return voices.map(({ ducking, ...v }) => (ducked && !ducking ? { ...v, gain: v.gain * DUCK_GAIN } : v))
}
