import {
  DEFAULT_TRANSFORM,
  SCHEMA_VERSION,
  type AspectPreset,
  type Project,
  type ProjectSettings,
  type Track,
  type TrackKind,
} from '../schema'
import { newId } from './ids'

export const ASPECT_SIZES: Record<Exclude<AspectPreset, 'custom'>, { width: number; height: number }> = {
  '9:16': { width: 1080, height: 1920 },
  '16:9': { width: 1920, height: 1080 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
}

export function defaultSettings(aspect: AspectPreset = '9:16'): ProjectSettings {
  const size = aspect === 'custom' ? ASPECT_SIZES['9:16'] : ASPECT_SIZES[aspect]
  return { aspect, ...size, fps: 30, sampleRate: 48000, background: '#000000' }
}

export function newTrack(kind: TrackKind, name: string, opts: Partial<Track> = {}): Track {
  return {
    id: newId('trk'),
    kind,
    name,
    main: false,
    muted: false,
    hidden: false,
    locked: false,
    volume: 1,
    clips: [],
    ...opts,
  }
}

/** A fresh reel: main footage track, overlay track for meme cutaways, text track, music + voiceover audio. */
export function createProject(opts: {
  name: string
  aspect?: AspectPreset
  brief?: string
  now?: string
}): Project {
  const now = opts.now ?? new Date().toISOString()
  return {
    schemaVersion: SCHEMA_VERSION,
    id: newId('prj'),
    name: opts.name,
    createdAt: now,
    updatedAt: now,
    settings: defaultSettings(opts.aspect),
    media: [],
    tracks: [
      newTrack('video', 'Footage', { main: true }),
      newTrack('video', 'Cutaways'),
      newTrack('text', 'Text'),
      newTrack('audio', 'Voiceover'),
      newTrack('audio', 'Music'),
    ],
    transitions: [],
    captions: [],
    transcripts: {},
    brief: opts.brief ?? '',
  }
}

export { DEFAULT_TRANSFORM }
