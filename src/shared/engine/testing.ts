import { DEFAULT_TRANSFORM, type MediaAsset, type MediaClip, type Project, type Transcript } from '../schema'
import { createProject } from './project'

/** Test helpers shared by every workstream's unit tests. */
export function fakeAsset(id = 'med_a', duration = 30): MediaAsset {
  return {
    id,
    kind: 'video',
    role: 'footage',
    path: `/tmp/${id}.mp4`,
    name: `${id}.mp4`,
    duration,
    width: 1080,
    height: 1920,
    fps: 30,
    hasAudio: true,
    addedAt: '2026-01-01T00:00:00.000Z',
  }
}

export function fakeMediaClip(
  over: Partial<MediaClip> & Pick<MediaClip, 'id' | 'start' | 'duration'>,
): MediaClip {
  return {
    type: 'media',
    mediaId: 'med_a',
    sourceIn: over.start,
    speed: 1,
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    fit: 'cover',
    transform: DEFAULT_TRANSFORM,
    effects: [],
    ducking: false,
    ...over,
  }
}

/** A project whose main track holds one 30s clip of med_a. */
export function fakeProject(): Project {
  const p = createProject({ name: 'Test', now: '2026-01-01T00:00:00.000Z' })
  p.media.push(fakeAsset())
  p.tracks[0]!.clips.push(fakeMediaClip({ id: 'clip_main', start: 0, duration: 30 }))
  return p
}

/**
 * A transcript for `mediaId` from [text, start, end] triples (source seconds). Segments are one
 * per sentence, like Whisper's.
 */
export function fakeTranscript(mediaId: string, words: [string, number, number][]): Transcript {
  const ws = words.map(([text, start, end]) => ({ text, start, end }))
  const segments: Transcript['segments'] = []
  let from = 0
  ws.forEach((w, i) => {
    if (/[.!?]$/.test(w.text) || i === ws.length - 1) {
      segments.push({
        start: ws[from]!.start,
        end: w.end,
        text: ws
          .slice(from, i + 1)
          .map((x) => x.text)
          .join(' '),
        wordStart: from,
        wordEnd: i + 1,
      })
      from = i + 1
    }
  })
  return {
    mediaId,
    language: 'en',
    model: 'fake',
    words: ws,
    segments,
    createdAt: '2026-01-01T00:00:00.000Z',
  }
}

/** Evenly spaced words: each `step` seconds long starting at `from`, so word i spans [from + i*step, from + (i+1)*step). */
export function spacedWords(text: string, from = 0, step = 0.4): [string, number, number][] {
  return text
    .split(/\s+/)
    .filter(Boolean)
    .map((t, i) => [t, from + i * step, from + (i + 1) * step])
}
