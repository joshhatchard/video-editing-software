import { produce, type Draft } from 'immer'
import { clipEnd, findClip } from '@shared/engine'
import type {
  CaptionMode,
  CaptionTrack,
  Clip,
  EditOp,
  Effect,
  EffectType,
  MediaClip,
  Project,
  TextAnimation,
  TextClip,
  TextStyle,
  Track,
  Transform,
  Transition,
  TransitionType,
} from '@shared/schema'
import { TextStyle as TextStyleSchema } from '@shared/schema'

/** Matches the engine's tolerance for "these two clips touch" (addTransition). */
export const ADJACENT_TOLERANCE = 0.05

export interface Selection {
  track: Track
  clip: Clip
  index: number
}

/** The one selected clip, or null for none / several / a stale id. */
export function singleSelection(project: Project, ids: readonly string[]): Selection | null {
  if (ids.length !== 1) return null
  return findClip(project, ids[0]!) ?? null
}

/** Clips on the same track that touch this one, which are the ones a transition can join. */
export function neighbours(track: Track, clip: Clip): { prev?: Clip; next?: Clip } {
  const prev = track.clips.find(
    (c) => c.id !== clip.id && Math.abs(clipEnd(c) - clip.start) <= ADJACENT_TOLERANCE,
  )
  const next = track.clips.find(
    (c) => c.id !== clip.id && Math.abs(c.start - clipEnd(clip)) <= ADJACENT_TOLERANCE,
  )
  return { prev, next }
}

export function transitionBetween(project: Project, fromId: string, toId: string): Transition | undefined {
  return project.transitions.find((t) => t.fromClipId === fromId && t.toClipId === toId)
}

/** Ops to set (or clear, with type null) the transition between two clips. The engine replaces an existing one. */
export function transitionOps(
  project: Project,
  fromClipId: string,
  toClipId: string,
  type: TransitionType | null,
  duration: number,
): EditOp[] {
  const existing = transitionBetween(project, fromClipId, toClipId)
  if (type === null) return existing ? [{ op: 'removeTransition', transitionId: existing.id }] : []
  return [{ op: 'addTransition', fromClipId, toClipId, type, duration: clamp(duration, 0.05, 3) }]
}

type ClipPropsPatch = Partial<Pick<MediaClip, 'speed' | 'volume' | 'fadeIn' | 'fadeOut' | 'label'>>

/** One setClipProps op with only the fields that changed, or none. Fades are kept inside the clip. */
export function clipPropsOps(clip: Clip, patch: ClipPropsPatch): EditOp[] {
  const op: Extract<EditOp, { op: 'setClipProps' }> = { op: 'setClipProps', clipId: clip.id }
  let changed = false
  if (patch.label !== undefined && patch.label !== (clip.label ?? '')) {
    op.label = patch.label
    changed = true
  }
  if (clip.type === 'media') {
    if (patch.speed !== undefined && patch.speed !== clip.speed) {
      op.speed = clamp(patch.speed, 0.1, 8)
      changed = true
    }
    if (patch.volume !== undefined && patch.volume !== clip.volume) {
      op.volume = clamp(patch.volume, 0, 4)
      changed = true
    }
    for (const k of ['fadeIn', 'fadeOut'] as const) {
      const v = patch[k]
      if (v !== undefined && v !== clip[k]) {
        op[k] = clamp(v, 0, clip.duration / 2)
        changed = true
      }
    }
  }
  return changed ? [op] : []
}

/**
 * Changes the edit list can't express yet (transform, fit, ducking, text position and animation).
 * Returns a new project for `replace()`, or the same project when nothing changed.
 */
export function updateClip(project: Project, clipId: string, recipe: (clip: Draft<Clip>) => void): Project {
  return produce(project, (draft) => {
    const hit = findClip(draft as Project, clipId) as { clip: Draft<Clip> } | undefined
    if (hit) recipe(hit.clip)
  })
}

export function setTransform(project: Project, clipId: string, patch: Partial<Transform>): Project {
  return updateClip(project, clipId, (c) => {
    if (c.type === 'media' || c.type === 'text') Object.assign(c.transform, patch)
  })
}

export function setMediaFields(
  project: Project,
  clipId: string,
  patch: Partial<Pick<MediaClip, 'fit' | 'ducking'>>,
): Project {
  return updateClip(project, clipId, (c) => {
    if (c.type === 'media') Object.assign(c, patch)
  })
}

export function setTextAnimation(
  project: Project,
  clipId: string,
  patch: Partial<Pick<TextClip, 'animationIn' | 'animationOut'>>,
): Project {
  return updateClip(project, clipId, (c) => {
    if (c.type === 'text') Object.assign(c, patch)
  })
}

// ---------------------------------------------------------------------------
// Effects and transitions: friendly names and sensible defaults
// ---------------------------------------------------------------------------

export const EFFECT_LABEL: Record<EffectType, string> = {
  zoomPunch: 'Zoom punch',
  shake: 'Shake',
  flash: 'Flash',
  glitch: 'Glitch',
  blur: 'Blur',
  slowZoom: 'Slow push-in',
  colorAdjust: 'Colour',
  blackAndWhite: 'Black and white',
}

export const TRANSITION_LABEL: Record<TransitionType, string> = {
  fade: 'Crossfade',
  dipToBlack: 'Dip to black',
  dipToWhite: 'Dip to white',
  flash: 'Flash',
  zoomPunch: 'Zoom punch',
  whip: 'Whip pan',
  slide: 'Slide',
  shake: 'Shake',
  glitch: 'Glitch',
}

export const ANIMATION_LABEL: Record<TextAnimation, string> = {
  none: 'None',
  pop: 'Pop',
  fade: 'Fade',
  slideUp: 'Slide up',
  typewriter: 'Typewriter',
}

/** Effects that cover the whole clip rather than a beat. */
const WHOLE_CLIP: EffectType[] = ['slowZoom', 'colorAdjust', 'blackAndWhite', 'blur']

/** An effect starting at `offset` (seconds into the clip, e.g. the playhead), sized for its type. */
export function newEffect(type: EffectType, clip: MediaClip, offset = 0): Omit<Effect, 'id'> {
  const whole = WHOLE_CLIP.includes(type)
  const start = whole ? 0 : clamp(offset, 0, Math.max(0, clip.duration - 0.05))
  const beat = type === 'flash' ? 0.15 : type === 'glitch' ? 0.25 : 0.35
  const duration = whole ? clip.duration : Math.min(beat, clip.duration - start)
  const params: Effect['params'] =
    type === 'colorAdjust' ? { brightness: 0, contrast: 0.1, saturation: 0.15 } : {}
  return { type, offset: round3(start), duration: round3(Math.max(0.05, duration)), intensity: 0.6, params }
}

// ---------------------------------------------------------------------------
// Text styles
// ---------------------------------------------------------------------------

/** Starting points for on-screen text. Original looks, tuned for 9:16. */
export const TEXT_PRESETS: { id: string; label: string; style: Partial<TextStyle> }[] = [
  {
    id: 'bold',
    label: 'Bold white',
    style: {
      color: '#ffffff',
      fontWeight: 800,
      strokeWidth: 0,
      shadow: true,
      backgroundColor: undefined,
      uppercase: false,
    },
  },
  {
    id: 'outline',
    label: 'Outline',
    style: {
      color: '#ffffff',
      fontWeight: 900,
      strokeColor: '#000000',
      strokeWidth: 0.006,
      shadow: false,
      backgroundColor: undefined,
    },
  },
  {
    id: 'bar',
    label: 'Headline bar',
    style: {
      color: '#000000',
      backgroundColor: '#ffffff',
      fontWeight: 700,
      fontSize: 0.032,
      shadow: false,
      strokeWidth: 0,
    },
  },
  {
    id: 'pop',
    label: 'Yellow pop',
    style: {
      color: '#ffe600',
      fontWeight: 900,
      strokeColor: '#000000',
      strokeWidth: 0.005,
      uppercase: true,
      shadow: true,
    },
  },
  {
    id: 'quiet',
    label: 'Quiet',
    style: {
      color: '#ffffff',
      fontWeight: 500,
      fontSize: 0.032,
      strokeWidth: 0,
      shadow: true,
      backgroundColor: '#00000099',
    },
  },
]

/** The style that is actually drawn (schema defaults filled in). */
export const fullStyle = (style: Partial<TextStyle> | undefined): TextStyle =>
  TextStyleSchema.parse(style ?? {})

/** A preset as an updateText patch. Keys a preset leaves undefined are cleared so a bar doesn't linger. */
export function presetPatch(id: string): Partial<TextStyle> | null {
  const preset = TEXT_PRESETS.find((p) => p.id === id)
  if (!preset) return null
  return { ...preset.style }
}

/** Which preset (if any) a style currently matches, so its button can show as chosen. */
export function matchingPreset(style: TextStyle): string | null {
  for (const p of TEXT_PRESETS) {
    const ok = Object.entries(p.style).every(([k, v]) => (style as Record<string, unknown>)[k] === v)
    if (ok) return p.id
  }
  return null
}

// ---------------------------------------------------------------------------
// Captions
// ---------------------------------------------------------------------------

export interface CaptionSettings {
  enabled: boolean
  mode: CaptionMode
  style: TextStyle
  highlightColor: string
  y: number
}

/** What the caption controls show: the project's first caption track, or the defaults the engine will use. */
export function captionSettings(project: Project): CaptionSettings {
  const cap: CaptionTrack | undefined = project.captions[0]
  return {
    enabled: cap?.enabled ?? false,
    mode: cap?.mode ?? 'word',
    style: fullStyle(
      cap?.style ?? { fontSize: 0.055, fontWeight: 900, strokeColor: '#000000', strokeWidth: 0.005 },
    ),
    highlightColor: cap?.highlightColor ?? '#ffe600',
    y: cap?.y ?? 0.72,
  }
}

/** One setCaptions op. Turning a setting on also turns captions on, since that's what the user is reaching for. */
export function captionOp(
  current: CaptionSettings,
  patch: Partial<Omit<CaptionSettings, 'style'>> & { style?: Partial<TextStyle> },
): EditOp {
  return {
    op: 'setCaptions',
    enabled: patch.enabled ?? (Object.keys(patch).length > 0 ? true : current.enabled),
    ...(patch.mode ? { mode: patch.mode } : {}),
    ...(patch.style ? { style: patch.style } : {}),
    ...(patch.highlightColor ? { highlightColor: patch.highlightColor } : {}),
    ...(patch.y !== undefined ? { y: clamp(patch.y, 0.05, 0.95) } : {}),
  }
}

/** Where captions sit, as named spots. */
export const CAPTION_POSITIONS = [
  { label: 'Top', y: 0.2 },
  { label: 'Middle', y: 0.5 },
  { label: 'Lower', y: 0.72 },
  { label: 'Bottom', y: 0.85 },
] as const

// ---------------------------------------------------------------------------

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const round3 = (v: number): number => Math.round(v * 1000) / 1000
