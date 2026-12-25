import { z } from 'zod'
import { Id, Seconds } from './common'
import { CutReason } from './analysis'
import { AspectPreset, CaptionMode, Effect, Keyframes, TextAnimation, TransitionType } from './project'
import { TextStylePatch, TransformPatch } from './style'

/**
 * The edit list is the ONE contract between the AI and the app. The AI never touches project JSON
 * directly: it returns these operations, the engine validates and applies them as a single undo step.
 *
 * Every op may carry `reason`, which the chat shows next to the change.
 */
const reason = z.string().max(300).optional()

export const EditOp = z.discriminatedUnion('op', [
  /** Remove a stretch of a media file's SOURCE time from every clip on the main track that uses it, closing the gap. Best op for cutting words by transcript timing. */
  z.object({
    op: z.literal('cutSource'),
    mediaId: Id,
    sourceStart: Seconds,
    sourceEnd: Seconds,
    cause: CutReason.optional(),
    reason,
  }),
  /** Remove a TIMELINE range across the given tracks (default: all unlocked tracks). `ripple` closes the gap. */
  z.object({
    op: z.literal('cutTimeline'),
    start: Seconds,
    end: Seconds,
    trackIds: z.array(Id).optional(),
    ripple: z.boolean().default(true),
    reason,
  }),
  z.object({ op: z.literal('splitClip'), clipId: Id, at: Seconds, reason }),
  z.object({ op: z.literal('deleteClip'), clipId: Id, ripple: z.boolean().default(false), reason }),
  z.object({ op: z.literal('moveClip'), clipId: Id, start: Seconds, trackId: Id.optional(), reason }),
  z.object({
    op: z.literal('trimClip'),
    clipId: Id,
    start: Seconds.optional(),
    duration: z.number().positive().optional(),
    sourceIn: Seconds.optional(),
    reason,
  }),
  z.object({
    op: z.literal('setClipProps'),
    clipId: Id,
    /** Playback speed, 0.5 (half speed) to 2 (double). The clip's length changes and later clips move to follow. */
    speed: z.number().min(0.5).max(2).optional(),
    volume: z.number().min(0).max(4).optional(),
    fadeIn: Seconds.optional(),
    fadeOut: Seconds.optional(),
    label: z.string().optional(),
    /** Media clips: fill the frame (crop) or show the whole picture. */
    fit: z.enum(['cover', 'contain']).optional(),
    /** Media clips: lower other audio (music) while this clip plays. */
    ducking: z.boolean().optional(),
    /** Media and text clips: fields given replace those of the static transform; others are kept. Keyframed properties still win while animated. */
    transform: TransformPatch.optional(),
    /** Text clips only. */
    animationIn: TextAnimation.optional(),
    animationOut: TextAnimation.optional(),
    reason,
  }),
  /** Track switches and level. `volume` scales every clip on the track. */
  z.object({
    op: z.literal('setTrackProps'),
    trackId: Id,
    name: z.string().min(1).optional(),
    muted: z.boolean().optional(),
    hidden: z.boolean().optional(),
    locked: z.boolean().optional(),
    volume: z.number().min(0).max(4).optional(),
    reason,
  }),
  /** Put a media asset (or library clip) on the timeline. With `overlay` it goes on a video track above the main one (meme cutaways). */
  z.object({
    op: z.literal('insertMedia'),
    mediaId: Id.optional(),
    libraryItemId: Id.optional(),
    start: Seconds,
    sourceIn: Seconds.default(0),
    duration: z.number().positive().optional(),
    placement: z.enum(['overlay', 'main', 'audio']).default('overlay'),
    muteOriginal: z.boolean().default(false),
    reason,
  }),
  z.object({
    op: z.literal('addTransition'),
    fromClipId: Id,
    toClipId: Id,
    type: TransitionType,
    duration: z.number().positive().max(3).default(0.3),
    reason,
  }),
  z.object({ op: z.literal('removeTransition'), transitionId: Id, reason }),
  z.object({ op: z.literal('addEffect'), clipId: Id, effect: Effect.omit({ id: true }), reason }),
  z.object({ op: z.literal('removeEffect'), clipId: Id, effectId: Id, reason }),
  /**
   * Animate a clip's position, zoom, rotation or opacity. Each property given replaces that
   * property's keyframes; an empty list makes it static again; properties not given are kept.
   * Times are seconds from the clip's start. Punch-in: scale [{t:0,value:1},{t:0.2,value:1.25}]
   * with x/y easing toward the subject.
   */
  z.object({ op: z.literal('setKeyframes'), clipId: Id, keyframes: Keyframes, reason }),
  z.object({
    op: z.literal('addText'),
    text: z.string().min(1),
    start: Seconds,
    duration: z.number().positive(),
    role: z.enum(['headline', 'text', 'title']).default('text'),
    style: TextStylePatch.optional(),
    y: z.number().min(0).max(1).optional(),
    animationIn: TextAnimation.optional(),
    reason,
  }),
  z.object({
    op: z.literal('updateText'),
    clipId: Id,
    text: z.string().optional(),
    style: TextStylePatch.optional(),
    reason,
  }),
  /** Turn captions on/off or switch style. Cues are (re)built from transcripts by the engine. */
  z.object({
    op: z.literal('setCaptions'),
    enabled: z.boolean(),
    mode: CaptionMode.optional(),
    style: TextStylePatch.optional(),
    highlightColor: z.string().optional(),
    y: z.number().min(0).max(1).optional(),
    reason,
  }),
  /** Background music from a media asset or library item, looped/trimmed to fit. */
  z.object({
    op: z.literal('addMusic'),
    mediaId: Id.optional(),
    libraryItemId: Id.optional(),
    start: Seconds.default(0),
    duration: z.number().positive().optional(),
    volume: z.number().min(0).max(4).default(0.25),
    duckUnderSpeech: z.boolean().default(true),
    reason,
  }),
  /** Generate speech with the computer's built-in voice and place it on an audio track. */
  z.object({
    op: z.literal('addVoiceover'),
    text: z.string().min(1),
    voiceId: z.string().optional(),
    rate: z.number().positive().optional(),
    start: Seconds,
    reason,
  }),
  z.object({ op: z.literal('setAspect'), aspect: AspectPreset, reason }),
])
export type EditOp = z.infer<typeof EditOp>
export type EditOpKind = EditOp['op']

export const EditList = z.object({
  /** One or two sentences the chat shows: what changed and why. */
  summary: z.string(),
  ops: z.array(EditOp),
})
export type EditList = z.infer<typeof EditList>

export const ApplyOpResult = z.object({
  index: z.number().int().nonnegative(),
  op: z.string(),
  ok: z.boolean(),
  error: z.string().optional(),
})
export type ApplyOpResult = z.infer<typeof ApplyOpResult>
