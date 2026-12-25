import { projectDuration } from '@shared/engine'
import type { MediaAsset, MediaClip, Project, Track } from '@shared/schema'

/**
 * Export audio: turns a Project into one ffmpeg filtergraph that mixes every audible clip.
 *
 * Clips go on three buses:
 * - speech: the main footage track, voiceover clips, and any clip with `ducking: true`
 * - music: clips whose asset role is `music`
 * - other: everything else (meme audio, b-roll, sfx), mixed as is
 * Music is ducked under speech with `sidechaincompress` (speech is the key), then all buses are summed and
 * loudness-normalised to about -14 LUFS, the level short-form platforms play at.
 *
 * Pure: no Node or Electron imports, so it is unit-tested directly.
 */

export type AudioBus = 'speech' | 'music' | 'other'

export interface AudioSegment {
  clipId: string
  /** Index into AudioPlan.inputs. */
  input: number
  bus: AudioBus
  /** Timeline start, seconds. */
  start: number
  /** Timeline length after speed, seconds (clamped to the end of the source file and of the reel). */
  duration: number
  sourceIn: number
  speed: number
  /** clip.volume × track.volume */
  gain: number
  fadeIn: number
  fadeOut: number
}

export interface AudioPlan {
  /** Absolute file paths, one per media asset that is heard. Each becomes one `-i`. */
  inputs: string[]
  segments: AudioSegment[]
  /** Length of the reel, seconds. The mix is padded/trimmed to exactly this. */
  duration: number
}

export interface DuckingSettings {
  enabled: boolean
  /** Speech level (linear, 0..1) above which music starts to duck. */
  threshold: number
  /** Compression ratio applied to music while speech is above threshold. */
  ratio: number
  attackMs: number
  releaseMs: number
}

export interface AudioMixOptions {
  sampleRate: number
  /** Integrated loudness target in LUFS. `null` skips loudness normalisation. */
  loudnessLufs: number | null
  ducking: DuckingSettings
}

export const DEFAULT_DUCKING: DuckingSettings = {
  enabled: true,
  threshold: 0.02,
  ratio: 8,
  attackMs: 20,
  releaseMs: 400,
}

export const defaultMixOptions = (project: Project): AudioMixOptions => ({
  sampleRate: project.settings.sampleRate,
  loudnessLufs: -14,
  ducking: DEFAULT_DUCKING,
})

/** Every cut gets at least this much fade so hard cuts don't click. */
export const EDGE_FADE = 0.01

function busFor(track: Track, clip: MediaClip, asset: MediaAsset): AudioBus {
  if (clip.ducking) return 'speech'
  if (asset.role === 'music') return 'music'
  if (asset.role === 'voiceover') return 'speech'
  if (track.main) return 'speech'
  return 'other'
}

/** Which clips are heard, from which file, on which bus. */
export function planAudio(project: Project): AudioPlan {
  const duration = projectDuration(project)
  const assets = new Map(project.media.map((m) => [m.id, m]))
  const inputIndex = new Map<string, number>()
  const inputs: string[] = []
  const segments: AudioSegment[] = []

  for (const track of project.tracks) {
    if (track.muted || track.volume <= 0) continue
    for (const clip of track.clips) {
      if (clip.type !== 'media' || clip.volume <= 0) continue
      const asset = assets.get(clip.mediaId)
      if (!asset || asset.kind === 'image' || !asset.hasAudio) continue
      if (clip.start >= duration) continue

      let length = Math.min(clip.duration, duration - clip.start)
      if (asset.duration > 0) length = Math.min(length, (asset.duration - clip.sourceIn) / clip.speed)
      if (!(length > 0.001)) continue

      let input = inputIndex.get(asset.path)
      if (input === undefined) {
        input = inputs.length
        inputs.push(asset.path)
        inputIndex.set(asset.path, input)
      }
      const half = length / 2
      segments.push({
        clipId: clip.id,
        input,
        bus: busFor(track, clip, asset),
        start: clip.start,
        duration: length,
        sourceIn: clip.sourceIn,
        speed: clip.speed,
        gain: clip.volume * track.volume,
        fadeIn: Math.min(Math.max(clip.fadeIn, EDGE_FADE), half),
        fadeOut: Math.min(Math.max(clip.fadeOut, EDGE_FADE), half),
      })
    }
  }
  return { inputs, segments, duration }
}

/** ffmpeg number formatting: fixed precision, no exponent, trailing zeros trimmed. */
export const num = (n: number, digits = 6): string => {
  const s = n.toFixed(digits)
  return s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s
}

/** `atempo` accepts 0.5..100 per instance; chain instances for slower speeds. */
export function atempoChain(speed: number): string[] {
  if (Math.abs(speed - 1) < 1e-9) return []
  const out: string[] = []
  let s = speed
  while (s < 0.5) {
    out.push('atempo=0.5')
    s /= 0.5
  }
  while (s > 100) {
    out.push('atempo=100')
    s /= 100
  }
  out.push(`atempo=${num(s)}`)
  return out
}

function segmentChain(seg: AudioSegment, sampleRate: number): string {
  const srcEnd = seg.sourceIn + seg.duration * seg.speed
  const f: string[] = [
    `atrim=start=${num(seg.sourceIn)}:end=${num(srcEnd)}`,
    'asetpts=PTS-STARTPTS',
    ...atempoChain(seg.speed),
    `aformat=sample_fmts=fltp:sample_rates=${sampleRate}:channel_layouts=stereo`,
  ]
  if (Math.abs(seg.gain - 1) > 1e-9) f.push(`volume=${num(seg.gain, 4)}`)
  if (seg.fadeIn > 0) f.push(`afade=t=in:st=0:d=${num(seg.fadeIn)}`)
  if (seg.fadeOut > 0)
    f.push(`afade=t=out:st=${num(Math.max(0, seg.duration - seg.fadeOut))}:d=${num(seg.fadeOut)}`)
  const delayMs = Math.round(seg.start * 1000)
  if (delayMs > 0) f.push(`adelay=delays=${delayMs}:all=1`)
  return f.join(',')
}

/** Sum labels into one; a single label is passed through with `anull`. */
function sum(labels: string[], out: string): string {
  if (labels.length === 1) return `${labels[0]}anull[${out}]`
  return `${labels.join('')}amix=inputs=${labels.length}:normalize=0:dropout_transition=0[${out}]`
}

export interface AudioFilter {
  /** Value for `-filter_complex`. */
  filter: string
  /** Output pad to `-map`, e.g. `[aout]`. */
  out: string
}

/** Build the whole audio filtergraph for a plan. Output is stereo at `sampleRate`, exactly `plan.duration` long. */
export function buildAudioFilter(plan: AudioPlan, opts: AudioMixOptions): AudioFilter {
  const sr = opts.sampleRate
  const dur = num(Math.max(plan.duration, 0.001))
  const tail = `aresample=${sr},aformat=sample_fmts=fltp:sample_rates=${sr}:channel_layouts=stereo,apad=whole_dur=${dur},atrim=end=${dur}`

  if (plan.segments.length === 0) {
    return { filter: `anullsrc=r=${sr}:cl=stereo,atrim=end=${dur}[aout]`, out: '[aout]' }
  }

  const parts: string[] = []

  // One input may feed several clips: split it once.
  const uses = new Map<number, number>()
  for (const s of plan.segments) uses.set(s.input, (uses.get(s.input) ?? 0) + 1)
  const nextUse = new Map<number, number>()
  for (const [input, count] of uses) {
    if (count > 1) {
      const outs = Array.from({ length: count }, (_, k) => `[in${input}_${k}]`).join('')
      parts.push(`[${input}:a]asplit=${count}${outs}`)
    }
  }
  const sourcePad = (input: number): string => {
    if ((uses.get(input) ?? 0) <= 1) return `[${input}:a]`
    const k = nextUse.get(input) ?? 0
    nextUse.set(input, k + 1)
    return `[in${input}_${k}]`
  }

  const buses: Record<AudioBus, string[]> = { speech: [], music: [], other: [] }
  plan.segments.forEach((seg, i) => {
    parts.push(`${sourcePad(seg.input)}${segmentChain(seg, sr)}[s${i}]`)
    buses[seg.bus].push(`[s${i}]`)
  })

  const finals: string[] = []
  const duck = opts.ducking.enabled && buses.speech.length > 0 && buses.music.length > 0
  if (buses.speech.length) {
    parts.push(sum(buses.speech, 'speech'))
    if (duck) {
      // sidechaincompress ends its output as soon as either input ends, and how much of the music it has
      // processed by then depends on thread timing. So the key is padded forever (the music ends the filter)
      // and the music gets an extra second that the final atrim cuts off. Output is then exact and repeatable.
      parts.push('[speech]asplit=2[speech_mix][speech_key_raw];[speech_key_raw]apad[speech_key]')
      finals.push('[speech_mix]')
    } else finals.push('[speech]')
  }
  if (buses.music.length) {
    parts.push(sum(buses.music, 'music'))
    if (duck) {
      const d = opts.ducking
      parts.push(
        `[music]apad=whole_dur=${num(Math.max(plan.duration, 0.001) + 1)}[music_padded];` +
          `[music_padded][speech_key]sidechaincompress=threshold=${num(d.threshold)}:ratio=${num(d.ratio)}` +
          `:attack=${num(d.attackMs)}:release=${num(d.releaseMs)}[music_ducked]`,
      )
      finals.push('[music_ducked]')
    } else finals.push('[music]')
  }
  if (buses.other.length) {
    parts.push(sum(buses.other, 'other'))
    finals.push('[other]')
  }

  const loud = opts.loudnessLufs === null ? '' : `loudnorm=I=${num(opts.loudnessLufs)}:TP=-1.5:LRA=11,`
  if (finals.length === 1) parts.push(`${finals[0]}${loud}${tail}[aout]`)
  else
    parts.push(
      `${finals.join('')}amix=inputs=${finals.length}:normalize=0:dropout_transition=0,${loud}${tail}[aout]`,
    )

  return { filter: parts.join(';'), out: '[aout]' }
}
