import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { MediaKind } from '@shared/schema'

const run = promisify(execFile)

/** What the library needs to know about a file. Kept small on purpose; the media pipeline (WS4) does the full probe. */
export interface LibraryProbe {
  kind: MediaKind
  duration: number
  width?: number
  height?: number
  fps?: number
  hasAudio: boolean
  sizeBytes?: number
}

export type ProbeFn = (path: string) => Promise<LibraryProbe>
/** Writes a JPEG still of `path` to `outPath`. May throw; thumbnails are optional. */
export type ThumbnailFn = (path: string, outPath: string, probe: LibraryProbe) => Promise<void>

interface FfprobeStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  avg_frame_rate?: string
  r_frame_rate?: string
  duration?: string
  disposition?: { attached_pic?: number }
}
interface FfprobeJson {
  streams?: FfprobeStream[]
  format?: { duration?: string; size?: string; format_name?: string }
}

const IMAGE_CODECS = new Set(['png', 'mjpeg', 'jpeg', 'webp', 'bmp', 'tiff'])

function parseRate(rate: string | undefined): number | undefined {
  if (!rate) return undefined
  const [n, d] = rate.split('/').map(Number)
  if (!n || !Number.isFinite(n)) return undefined
  const fps = d ? n / d : n
  return fps > 0 && fps < 1000 ? Math.round(fps * 1000) / 1000 : undefined
}

/** Turns `ffprobe -print_format json -show_format -show_streams` output into a LibraryProbe. Pure, unit-tested. */
export function parseFfprobe(json: FfprobeJson): LibraryProbe {
  const streams = json.streams ?? []
  // Album art in an mp3 shows up as a video stream with attached_pic; it is still an audio file.
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const audio = streams.find((s) => s.codec_type === 'audio')
  const duration = Number(json.format?.duration ?? video?.duration ?? audio?.duration ?? 0)
  const size = Number(json.format?.size)
  const isStill =
    !!video &&
    !audio &&
    (IMAGE_CODECS.has(video.codec_name ?? '') || /image2|_pipe$/.test(json.format?.format_name ?? '')) &&
    !(duration > 0.5)
  const kind: MediaKind = video ? (isStill ? 'image' : 'video') : audio ? 'audio' : 'image'
  return {
    kind,
    duration: kind === 'image' || !Number.isFinite(duration) ? 0 : Math.max(0, duration),
    width: video?.width,
    height: video?.height,
    fps: kind === 'video' ? (parseRate(video?.avg_frame_rate) ?? parseRate(video?.r_frame_rate)) : undefined,
    hasAudio: !!audio,
    sizeBytes: Number.isFinite(size) && size >= 0 ? Math.round(size) : undefined,
  }
}

export function makeFfprobe(ffprobe: string): ProbeFn {
  return async (path) => {
    const { stdout } = await run(
      ffprobe,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path],
      { maxBuffer: 8 * 1024 * 1024 },
    )
    return parseFfprobe(JSON.parse(stdout) as FfprobeJson)
  }
}

/** One frame a little way in (skips black first frames), scaled to 320px wide. */
export function makeFfmpegThumbnail(ffmpeg: string): ThumbnailFn {
  return async (path, outPath, probe) => {
    if (probe.kind === 'audio') throw new Error('no picture in an audio file')
    const at = probe.kind === 'video' ? Math.min(1, probe.duration / 3) : 0
    await run(ffmpeg, [
      '-v',
      'error',
      '-y',
      '-ss',
      at.toFixed(3),
      '-i',
      path,
      '-frames:v',
      '1',
      '-vf',
      'scale=320:-2',
      '-q:v',
      '4',
      outPath,
    ])
  }
}
