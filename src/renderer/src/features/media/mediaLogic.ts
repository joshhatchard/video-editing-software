import type { EditOp, LibraryItem, MediaAsset, MediaRole, Project } from '@shared/schema'

/** File types per kind, matching what ffmpeg reads well. Used for pickers and for sorting dropped files. */
export const EXTENSIONS = {
  video: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi', 'gif'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus'],
  image: ['png', 'jpg', 'jpeg', 'webp'],
} as const

export type FileFilter = { name: string; extensions: string[] }

/** Picker filters for each import button. */
export function filtersFor(role: MediaRole): FileFilter[] {
  const video = [...EXTENSIONS.video]
  const audio = [...EXTENSIONS.audio]
  const image = [...EXTENSIONS.image]
  switch (role) {
    case 'music':
    case 'voiceover':
    case 'sfx':
      return [{ name: 'Audio', extensions: audio }]
    case 'footage':
      return [{ name: 'Video', extensions: video }]
    case 'meme':
    case 'broll':
      return [
        { name: 'Video and images', extensions: [...video, ...image] },
        { name: 'Audio', extensions: audio },
      ]
  }
}

const ext = (path: string): string => path.split(/[\\/]/).pop()!.split('.').pop()!.toLowerCase()

export function kindOfPath(path: string): 'video' | 'audio' | 'image' | null {
  const e = ext(path)
  if ((EXTENSIONS.video as readonly string[]).includes(e)) return 'video'
  if ((EXTENSIONS.audio as readonly string[]).includes(e)) return 'audio'
  if ((EXTENSIONS.image as readonly string[]).includes(e)) return 'image'
  return null
}

/** Dropped files with no button pressed: audio becomes music, pictures b-roll, video footage. Other files are skipped. */
export function groupDroppedPaths(paths: readonly string[]): Partial<Record<MediaRole, string[]>> {
  const out: Partial<Record<MediaRole, string[]>> = {}
  for (const p of paths) {
    const kind = kindOfPath(p)
    if (!kind) continue
    const role: MediaRole = kind === 'audio' ? 'music' : kind === 'image' ? 'broll' : 'footage'
    ;(out[role] ??= []).push(p)
  }
  return out
}

/** Adds assets to a copy of the project, skipping files already imported with the same role. */
export function addAssets(
  project: Project,
  assets: readonly MediaAsset[],
): { project: Project; added: MediaAsset[] } {
  const seen = new Set(project.media.map((m) => `${m.role}\u0000${m.path}`))
  const added: MediaAsset[] = []
  for (const a of assets) {
    const key = `${a.role}\u0000${a.path}`
    if (seen.has(key)) continue
    seen.add(key)
    added.push(a)
  }
  return { project: added.length ? { ...project, media: [...project.media, ...added] } : project, added }
}

/** Ids of media that some clip on the timeline still uses. */
export function usedMediaIds(project: Project): Set<string> {
  const ids = new Set<string>()
  for (const t of project.tracks) for (const c of t.clips) if (c.type === 'media') ids.add(c.mediaId)
  return ids
}

/** Removes an asset nobody uses. Returns the same project when the asset is on the timeline. */
export function removeUnusedAsset(project: Project, mediaId: string): Project {
  if (usedMediaIds(project).has(mediaId)) return project
  const { [mediaId]: _gone, ...transcripts } = project.transcripts
  return { ...project, media: project.media.filter((m) => m.id !== mediaId), transcripts }
}

export const ROLE_ORDER: MediaRole[] = ['footage', 'broll', 'meme', 'music', 'voiceover', 'sfx']
export const ROLE_LABEL: Record<MediaRole, string> = {
  footage: 'Footage',
  broll: 'B-roll',
  meme: 'Memes',
  music: 'Music',
  voiceover: 'Voiceover',
  sfx: 'Sound effects',
}

export function groupByRole(media: readonly MediaAsset[]): { role: MediaRole; items: MediaAsset[] }[] {
  return ROLE_ORDER.map((role) => ({ role, items: media.filter((m) => m.role === role) })).filter(
    (g) => g.items.length > 0,
  )
}

/** "awkward, Shock #reaction" -> ['awkward', 'shock', 'reaction'] (same rules as the library store). */
export function parseTags(input: string): string[] {
  const out: string[] = []
  for (const raw of input.split(/[,#\n]/)) {
    const t = raw.trim().replace(/\s+/g, ' ').toLowerCase()
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}

export function tagCounts(items: readonly LibraryItem[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const it of items) for (const t of it.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
}

/** 3.4 -> "0:03", 75 -> "1:15". Stills show a dash. */
export function formatDuration(seconds: number): string {
  if (!(seconds > 0)) return '–'
  const s = Math.round(seconds)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/**
 * The edit to put an asset on the timeline at the playhead. Music goes under the whole edit (and ducks under
 * speech), voiceover and sound effects on an audio track, memes and b-roll as an overlay cutaway, footage on the main track.
 */
export function placeAssetOps(asset: MediaAsset, at: number): EditOp[] {
  const start = Math.max(0, at)
  switch (asset.role) {
    case 'music':
      return [{ op: 'addMusic', mediaId: asset.id, start, volume: 0.25, duckUnderSpeech: true }]
    case 'voiceover':
    case 'sfx':
      return [
        { op: 'insertMedia', mediaId: asset.id, start, sourceIn: 0, placement: 'audio', muteOriginal: false },
      ]
    case 'footage':
      return [
        { op: 'insertMedia', mediaId: asset.id, start, sourceIn: 0, placement: 'main', muteOriginal: false },
      ]
    case 'meme':
    case 'broll': {
      // Stills get a short default length; the engine trims video to the asset.
      const duration = asset.kind === 'image' ? 2 : undefined
      return [
        {
          op: 'insertMedia',
          mediaId: asset.id,
          start,
          sourceIn: 0,
          ...(duration ? { duration } : {}),
          placement: asset.kind === 'audio' ? 'audio' : 'overlay',
          muteOriginal: false,
        },
      ]
    }
  }
}

/** Reads absolute paths from a drop. Electron 32+ needs the preload's webUtils.getPathForFile; older builds set File.path. */
export function droppedPaths(files: Iterable<File>, pathFor?: (f: File) => string): string[] {
  const out: string[] = []
  for (const f of files) {
    const p = pathFor?.(f) || (f as File & { path?: string }).path
    if (p) out.push(p)
  }
  return out
}

// ---------------------------------------------------------------------------
// Music library
// ---------------------------------------------------------------------------

/** Tempo words the library adds from the measured BPM. */
export const TEMPO_TAGS = ['slow', 'mid tempo', 'upbeat', 'fast'] as const
/** Mood tags offered as one-tap chips when tagging a track. */
export const MOOD_SUGGESTIONS = [
  'chill',
  'hype',
  'happy',
  'sad',
  'dramatic',
  'funny',
  'emotional',
  'lofi',
] as const
const AUTO_TAGS = new Set<string>([...TEMPO_TAGS, 'energetic', 'calm'])

/** "124 bpm" in the tags -> 124. */
export function bpmOf(tags: readonly string[]): number | null {
  for (const t of tags) {
    const m = /^(\d{2,3}) bpm$/.exec(t)
    if (m) return Number(m[1])
  }
  return null
}

/** The tags worth filtering music by: tempo words first (in order), then moods by how common they are. */
export function musicFacets(items: readonly LibraryItem[]): { tempo: string[]; moods: string[] } {
  const present = new Set(items.flatMap((i) => i.tags))
  const tempo = TEMPO_TAGS.filter((t) => present.has(t))
  const moods = tagCounts(items)
    .map((t) => t.tag)
    .filter((t) => !(TEMPO_TAGS as readonly string[]).includes(t) && bpmOf([t]) === null)
  return { tempo, moods }
}

/** Short line under a track: "124 bpm · upbeat · hype, chill". */
export function musicSummary(item: LibraryItem): string {
  const bpm = bpmOf(item.tags)
  const tempo = item.tags.find((t) => (TEMPO_TAGS as readonly string[]).includes(t))
  const moods = item.tags.filter((t) => !AUTO_TAGS.has(t) && bpmOf([t]) === null)
  return [bpm ? `${bpm} bpm` : null, tempo, moods.join(', ') || null].filter(Boolean).join(' · ')
}
