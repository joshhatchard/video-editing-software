import { z } from 'zod'
import { Color, Id, Seconds } from './common'
import { MediaAsset } from './media'
import { Transcript } from './transcript'
import { TextStyle, Transform } from './style'

export const SCHEMA_VERSION = 1 as const

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export const AspectPreset = z.enum(['9:16', '16:9', '1:1', '4:5', 'custom'])
export type AspectPreset = z.infer<typeof AspectPreset>

export const ProjectSettings = z.object({
  aspect: AspectPreset,
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  fps: z.number().positive(),
  sampleRate: z.number().int().positive(),
  background: Color,
})
export type ProjectSettings = z.infer<typeof ProjectSettings>

// ---------------------------------------------------------------------------
// Effects (applied to one clip over a time window) and transitions (between two clips)
// ---------------------------------------------------------------------------

/** Punchy one-shot effects placed on a clip. Most short-form "transitions" are really these at a cut point. */
export const EffectType = z.enum([
  'zoomPunch', // quick scale-in then settle
  'shake', // camera shake
  'flash', // white flash
  'glitch', // RGB split + slice jitter
  'blur',
  'slowZoom', // Ken Burns style push-in across the window
  'colorAdjust', // brightness/contrast/saturation via params
  'blackAndWhite',
])
export type EffectType = z.infer<typeof EffectType>

export const Effect = z.object({
  id: Id,
  type: EffectType,
  /** Start relative to the clip's start on the timeline. */
  offset: Seconds,
  duration: z.number().positive(),
  intensity: z.number().min(0).max(1).default(0.6),
  params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).default({}),
})
export type Effect = z.infer<typeof Effect>

export const TransitionType = z.enum([
  'fade', // crossfade
  'dipToBlack',
  'dipToWhite',
  'flash', // hard cut hidden under a white flash
  'zoomPunch', // zoom into A, land zoomed on B and settle
  'whip', // fast directional motion blur pan
  'slide',
  'shake',
  'glitch',
  'spin', // A spins away while zooming, B spins in
  'iris', // B opens from a growing circle in the middle
  'lightLeak', // crossfade under a warm light sweep
  'stretch', // A stretches out sideways, B snaps back with a little overshoot
  'blurDissolve', // crossfade through a heavy blur
  'split', // A splits down the middle and slides apart to reveal B
])
export type TransitionType = z.infer<typeof TransitionType>

/**
 * A transition between two adjacent clips on the same track. It is centred on the cut:
 * it starts `duration/2` before `fromClip` ends and finishes `duration/2` after `toClip` starts.
 */
export const Transition = z.object({
  id: Id,
  type: TransitionType,
  trackId: Id,
  fromClipId: Id,
  toClipId: Id,
  duration: z.number().positive().max(3),
  params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).default({}),
})
export type Transition = z.infer<typeof Transition>

// ---------------------------------------------------------------------------
// Clips
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Keyframes (animated transform: zoom/pan punch-ins, slides, fades)
// ---------------------------------------------------------------------------

/** How a value moves from one keyframe to the next. `hold` jumps at the next keyframe. */
export const Easing = z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold'])
export type Easing = z.infer<typeof Easing>

/** Transform fields that can be animated. Same units as `Transform` (x/y are frame fractions, rotation in degrees). */
export const KeyframeProperty = z.enum(['x', 'y', 'scale', 'rotation', 'opacity'])
export type KeyframeProperty = z.infer<typeof KeyframeProperty>

export const Keyframe = z.object({
  /** Seconds from the clip's start on the timeline (0 = first frame of the clip). */
  t: Seconds,
  value: z.number(),
  /** Shapes the move from this keyframe to the next one. */
  easing: Easing.default('easeInOut'),
})
export type Keyframe = z.infer<typeof Keyframe>

/**
 * Per-property keyframe lists, sorted by `t`. A property with keyframes overrides the same field
 * of the clip's `transform` (before the first keyframe it holds the first value, after the last it
 * holds the last); properties without keyframes stay at `transform`. Evaluate with the engine's
 * `transformAt(clip, time)`.
 */
export const Keyframes = z.object({
  x: z.array(Keyframe).optional(),
  y: z.array(Keyframe).optional(),
  scale: z.array(Keyframe).optional(),
  rotation: z.array(Keyframe).optional(),
  opacity: z.array(Keyframe).optional(),
})
export type Keyframes = z.infer<typeof Keyframes>

const ClipBase = z.object({
  id: Id,
  /** Timeline time where the clip starts. */
  start: Seconds,
  /** Length on the timeline (after speed is applied). */
  duration: z.number().positive(),
  /** Free label; the AI uses it to explain itself ("best take", "meme: shocked cat"). */
  label: z.string().optional(),
  /** Animated transform. Optional so existing projects and clip builders stay valid. */
  keyframes: Keyframes.optional(),
})

/** Video, audio or still image from a MediaAsset. */
export const MediaClip = ClipBase.extend({
  type: z.literal('media'),
  mediaId: Id,
  /** Source time where playback begins. Source end = sourceIn + duration * speed. */
  sourceIn: Seconds,
  speed: z.number().positive().default(1),
  volume: z.number().min(0).max(4).default(1),
  fadeIn: Seconds.default(0),
  fadeOut: Seconds.default(0),
  fit: z.enum(['cover', 'contain']).default('cover'),
  transform: Transform,
  effects: z.array(Effect).default([]),
  /** Lower other audio while this clip plays (for voiceover over music). */
  ducking: z.boolean().default(false),
})
export type MediaClip = z.infer<typeof MediaClip>

/**
 * - `bounce`: drops in from above and bounces to rest.
 * - `karaoke`: colour fills along the words as they are spoken (captions) or across the clip (text).
 * - `emojiPop`: big springy pop with a tilt; on captions, emoji words land with an extra pop.
 */
export const TextAnimation = z.enum([
  'none',
  'pop',
  'fade',
  'slideUp',
  'typewriter',
  'bounce',
  'karaoke',
  'emojiPop',
])
export type TextAnimation = z.infer<typeof TextAnimation>

/** On-screen text. `role: 'headline'` is the whole-sentence caption pinned at the top of a reel. */
export const TextClip = ClipBase.extend({
  type: z.literal('text'),
  role: z.enum(['headline', 'text', 'title']).default('text'),
  text: z.string(),
  style: TextStyle,
  transform: Transform,
  animationIn: TextAnimation.default('pop'),
  animationOut: TextAnimation.default('none'),
})
export type TextClip = z.infer<typeof TextClip>

export const Clip = z.discriminatedUnion('type', [MediaClip, TextClip])
export type Clip = z.infer<typeof Clip>

// ---------------------------------------------------------------------------
// Tracks
// ---------------------------------------------------------------------------

/**
 * Render order: tracks later in `Project.tracks` draw on top. The first video track
 * whose `main` flag is set is the spoken footage the auto-cut works on.
 */
export const TrackKind = z.enum(['video', 'audio', 'text'])
export type TrackKind = z.infer<typeof TrackKind>

export const Track = z.object({
  id: Id,
  kind: TrackKind,
  name: z.string(),
  main: z.boolean().default(false),
  muted: z.boolean().default(false),
  hidden: z.boolean().default(false),
  locked: z.boolean().default(false),
  volume: z.number().min(0).max(4).default(1),
  /** Sorted by start, never overlapping. Engine functions keep this invariant. */
  clips: z.array(Clip),
})
export type Track = z.infer<typeof Track>

// ---------------------------------------------------------------------------
// Captions (generated from transcripts, kept in TIMELINE time)
// ---------------------------------------------------------------------------

export const CaptionWord = z.object({ text: z.string(), start: Seconds, end: Seconds })
export type CaptionWord = z.infer<typeof CaptionWord>

export const CaptionCue = z.object({
  id: Id,
  start: Seconds,
  end: Seconds,
  text: z.string(),
  words: z.array(CaptionWord),
})
export type CaptionCue = z.infer<typeof CaptionCue>

/**
 * - `word`: viral style, a few words at a time with the spoken word highlighted.
 * - `phrase`: whole sentence on screen while it is spoken.
 */
export const CaptionMode = z.enum(['word', 'phrase'])
export type CaptionMode = z.infer<typeof CaptionMode>

export const CaptionTrack = z.object({
  id: Id,
  enabled: z.boolean().default(true),
  mode: CaptionMode,
  style: TextStyle,
  highlightColor: Color.default('#ffe600'),
  /** Vertical centre as a fraction of frame height. */
  y: z.number().min(0).max(1).default(0.72),
  maxWordsPerCue: z.number().int().positive().default(3),
  animation: TextAnimation.default('pop'),
  /** Regenerated from transcripts whenever the main track is edited, unless the user edited cues by hand. */
  manuallyEdited: z.boolean().default(false),
  cues: z.array(CaptionCue),
})
export type CaptionTrack = z.infer<typeof CaptionTrack>

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------

export const Project = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  id: Id,
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  settings: ProjectSettings,
  media: z.array(MediaAsset),
  tracks: z.array(Track),
  transitions: z.array(Transition),
  captions: z.array(CaptionTrack),
  /** Keyed by MediaAsset id. */
  transcripts: z.record(z.string(), Transcript),
  /** The caption the user typed when creating the reel; the AI uses it as the hook/headline. */
  brief: z.string().default(''),
  /** The AI conversation is resumed per project (Claude Code --resume / Codex resumeThread). */
  aiSession: z.object({ provider: z.string(), sessionId: z.string() }).optional(),
})
export type Project = z.infer<typeof Project>
