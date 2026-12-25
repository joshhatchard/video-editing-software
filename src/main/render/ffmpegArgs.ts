import type { ExportPreset, Project } from '@shared/schema'
import { projectDuration } from '@shared/engine'
import { buildAudioFilter, num, type AudioMixOptions, type AudioPlan } from './audioMix'

/**
 * Pure builders for the two ffmpeg runs of an export:
 *   1. mix audio → temporary WAV (so the encode below has one simple audio input)
 *   2. RGBA frames on stdin (drawn by drawFrame in the hidden render window) + that WAV → H.264/AAC MP4
 */

const COMMON = ['-y', '-hide_banner', '-loglevel', 'error', '-nostdin']

/** What the render window draws and what ffmpeg encodes. */
export interface FramePlan {
  /** Canvas size the frames are drawn at (the project's own size, so drawFrame sees its usual numbers). */
  sourceWidth: number
  sourceHeight: number
  /** Encoded size (the preset), always even for yuv420p. */
  width: number
  height: number
  fps: number
  frameCount: number
  duration: number
}

const even = (n: number): number => Math.max(2, Math.floor(n / 2) * 2)

export function planFrames(project: Project, preset: ExportPreset): FramePlan {
  const duration = projectDuration(project)
  const fps = preset.fps
  return {
    sourceWidth: project.settings.width,
    sourceHeight: project.settings.height,
    width: even(preset.width),
    height: even(preset.height),
    fps,
    frameCount: Math.max(1, Math.round(duration * fps)),
    duration,
  }
}

/** Timeline time of frame `i`. */
export const frameTime = (i: number, fps: number): number => i / fps

export function audioMixArgs(plan: AudioPlan, outWav: string, opts: AudioMixOptions): string[] {
  const { filter, out } = buildAudioFilter(plan, opts)
  return [
    ...COMMON,
    ...plan.inputs.flatMap((p) => ['-i', p]),
    '-filter_complex',
    filter,
    '-map',
    out,
    '-c:a',
    'pcm_s16le',
    '-ar',
    String(opts.sampleRate),
    '-ac',
    '2',
    '-progress',
    'pipe:1',
    '-nostats',
    outWav,
  ]
}

export interface EncodeOptions {
  frames: FramePlan
  preset: ExportPreset
  audioWav: string
  outPath: string
  /** x264 speed preset. `medium` is the default trade-off; tests use `ultrafast`. */
  x264Preset?: string
}

/** Raw RGBA frames on stdin (pipe:0) + WAV → MP4 (H.264 high, yuv420p, BT.709, AAC, +faststart). */
export function encodeArgs(o: EncodeOptions): string[] {
  const { frames: f, preset } = o
  const vf = `scale=${f.width}:${f.height}:flags=lanczos:out_color_matrix=bt709:out_range=tv,format=yuv420p`
  return [
    ...COMMON,
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgba',
    '-s',
    `${f.sourceWidth}x${f.sourceHeight}`,
    '-framerate',
    num(f.fps),
    '-i',
    'pipe:0',
    '-i',
    o.audioWav,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-vf',
    vf,
    '-c:v',
    'libx264',
    '-preset',
    o.x264Preset ?? 'medium',
    '-crf',
    String(preset.crf),
    '-profile:v',
    'high',
    '-pix_fmt',
    'yuv420p',
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-color_range',
    'tv',
    '-r',
    num(f.fps),
    '-c:a',
    'aac',
    '-b:a',
    `${preset.audioBitrateKbps}k`,
    '-t',
    num(f.frameCount / f.fps),
    '-movflags',
    '+faststart',
    '-f',
    'mp4',
    o.outPath,
  ]
}

/** Parses ffmpeg `-progress` key=value output. Returns seconds written so far, and whether ffmpeg said `end`. */
export function parseProgress(chunk: string): { outTime?: number; end: boolean } {
  let outTime: number | undefined
  let end = false
  for (const line of chunk.split(/\r?\n/)) {
    const [k, v] = line.split('=')
    if (k === 'out_time_us' || k === 'out_time_ms') {
      // Both are microseconds (out_time_ms is misnamed in ffmpeg).
      const us = Number(v)
      if (Number.isFinite(us) && us >= 0) outTime = us / 1e6
    } else if (k === 'progress' && v?.trim() === 'end') end = true
  }
  return { outTime, end }
}
