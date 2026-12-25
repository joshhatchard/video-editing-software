import { extname } from 'node:path'
import type { MediaKind, ProbeResult } from '@shared/schema'
import { runTool } from './ffmpeg'

/** The subset of `ffprobe -print_format json -show_format -show_streams` we read. */
export interface FfprobeJson {
  streams?: FfprobeStream[]
  format?: { format_name?: string; duration?: string; size?: string }
}
export interface FfprobeStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  avg_frame_rate?: string
  r_frame_rate?: string
  duration?: string
  pix_fmt?: string
  disposition?: { attached_pic?: number }
  tags?: { rotate?: string }
  side_data_list?: { side_data_type?: string; rotation?: number }[]
}

export const IMAGE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.bmp',
  '.tif',
  '.tiff',
  '.heic',
  '.avif',
])
const STILL_CODECS = new Set(['mjpeg', 'png', 'webp', 'bmp', 'tiff', 'hevc_image', 'av1_image'])

/** "30000/1001" -> 29.97. Returns undefined for "0/0" or junk. */
export function parseRate(rate: string | undefined): number | undefined {
  if (!rate) return undefined
  const [n, d] = rate.split('/').map(Number)
  const value = d === undefined ? n : n !== undefined && d ? n / d : NaN
  return value !== undefined && Number.isFinite(value) && value > 0 && value < 1000
    ? Math.round(value * 1000) / 1000
    : undefined
}

/** Clockwise display rotation in degrees (0, 90, 180, 270), from old `rotate` tags or newer display-matrix side data. */
export function rotationOf(stream: FfprobeStream): number {
  let deg = 0
  if (stream.tags?.rotate) deg = Number(stream.tags.rotate)
  else {
    const side = stream.side_data_list?.find((s) => typeof s.rotation === 'number')
    // Display matrix rotation is counter-clockwise; `rotate` tags are clockwise.
    if (side?.rotation !== undefined) deg = -side.rotation
  }
  if (!Number.isFinite(deg)) return 0
  return (((Math.round(deg / 90) * 90) % 360) + 360) % 360
}

const num = (v: string | undefined): number | undefined => {
  const n = v === undefined ? NaN : Number(v)
  return Number.isFinite(n) ? n : undefined
}

/**
 * Turn ffprobe output into a ProbeResult. Width/height are DISPLAY dimensions (swapped for portrait phone
 * footage stored rotated), because that's what the compositor and the proxy (ffmpeg auto-rotates) see.
 */
export function parseProbe(json: FfprobeJson, filePath: string, sizeBytes?: number): ProbeResult {
  const formatName = json.format?.format_name ?? ''
  // ffprobe happily "decodes" plain text as an ANSI-art video (format tty); that's not media.
  if (formatName === 'tty') throw new Error('Text file, not media')
  const streams = (json.streams ?? []).filter((s) => s.codec_name !== 'ansi')
  const ext = extname(filePath).toLowerCase()
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const audio = streams.find((s) => s.codec_type === 'audio')

  let kind: MediaKind
  if (video) {
    const still =
      IMAGE_EXTENSIONS.has(ext) ||
      (STILL_CODECS.has(video.codec_name ?? '') && /image2|_pipe/.test(formatName) && !audio)
    kind = still ? 'image' : 'video'
  } else if (audio) kind = 'audio'
  else throw new Error('No video, audio or image stream found')

  const rotation = video ? rotationOf(video) : 0
  const swap = rotation === 90 || rotation === 270
  const w = video?.width
  const h = video?.height
  const duration =
    kind === 'image' ? 0 : (num(json.format?.duration) ?? num(video?.duration) ?? num(audio?.duration) ?? 0)

  return {
    kind,
    duration: Math.max(0, duration),
    width: video ? (swap ? h : w) : undefined,
    height: video ? (swap ? w : h) : undefined,
    fps: kind === 'video' ? (parseRate(video?.avg_frame_rate) ?? parseRate(video?.r_frame_rate)) : undefined,
    hasAudio: Boolean(audio),
    sizeBytes: sizeBytes ?? num(json.format?.size),
    videoCodec: video?.codec_name,
    audioCodec: audio?.codec_name,
    rotation: video ? rotation : undefined,
  }
}

/** Extra facts the proxy decision needs that ProbeResult doesn't carry. */
export interface ProbeDetails {
  result: ProbeResult
  pixFmt?: string
  formatName: string
}

export async function probeFile(
  ffprobe: string,
  filePath: string,
  sizeBytes?: number,
  signal?: AbortSignal,
): Promise<ProbeDetails> {
  const { stdout } = await runTool(
    ffprobe,
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath],
    { signal },
  )
  const json = JSON.parse(stdout.toString('utf8')) as FfprobeJson
  const video = json.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  return {
    result: parseProbe(json, filePath, sizeBytes),
    pixFmt: video?.pix_fmt,
    formatName: json.format?.format_name ?? '',
  }
}
