import { extname } from 'node:path'
import type { ProbeDetails } from './probe'

/** Codecs and containers Chromium's <video> plays smoothly everywhere. Anything else gets a proxy. */
const PLAYABLE_CODECS = new Set(['h264', 'vp8', 'vp9', 'av1'])
const PLAYABLE_CONTAINERS = new Set(['.mp4', '.m4v', '.mov', '.webm'])
/** Longest side above this (4K phone footage) gets a proxy so scrubbing stays smooth. */
const MAX_PLAYABLE_LONG_SIDE = 1920
/** Short side of the proxy ("720p"), so a 9:16 clip becomes 720x1280. */
export const PROXY_SHORT_SIDE = 720

/** Why a video needs a preview proxy, or null when the original plays fine. Export always uses the original. */
export function proxyReason(details: ProbeDetails, filePath: string): string | null {
  const r = details.result
  if (r.kind !== 'video') return null
  const codec = r.videoCodec ?? 'unknown'
  if (!PLAYABLE_CODECS.has(codec)) return `codec ${codec}`
  if (!PLAYABLE_CONTAINERS.has(extname(filePath).toLowerCase()))
    return `container ${extname(filePath) || 'none'}`
  if (details.pixFmt && !/^yuvj?420p$/.test(details.pixFmt)) return `pixel format ${details.pixFmt}`
  const long = Math.max(r.width ?? 0, r.height ?? 0)
  if (long > MAX_PLAYABLE_LONG_SIDE) return `${long}px is larger than ${MAX_PLAYABLE_LONG_SIDE}px`
  return null
}

/**
 * 720p H.264 proxy: short keyframe interval for snappy seeking, faststart for progressive playback.
 * ffmpeg auto-rotates, so the proxy is stored upright and matches the asset's display width/height.
 */
export function proxyArgs(input: string, output: string, hasAudio: boolean): string[] {
  const s = PROXY_SHORT_SIDE
  return [
    '-y',
    '-v',
    'error',
    '-stats_period',
    '0.5',
    '-stats',
    '-i',
    input,
    '-map',
    '0:v:0',
    ...(hasAudio ? ['-map', '0:a:0?'] : []),
    '-vf',
    // Only shrink: the min() keeps small clips at their own size. -2 keeps the other side even, as H.264 needs.
    `scale='if(gt(iw,ih),-2,min(${s},iw))':'if(gt(iw,ih),min(${s},ih),-2)',format=yuv420p`,
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '26',
    '-g',
    '15',
    '-keyint_min',
    '15',
    ...(hasAudio ? ['-c:a', 'aac', '-b:a', '128k', '-ac', '2'] : ['-an']),
    '-movflags',
    '+faststart',
    output,
  ]
}

/** Seconds into a clip for its poster frame: 1 s in, or 10 % for short clips. */
export const thumbnailTime = (duration: number): number => Math.max(0, Math.min(1, duration * 0.1))

/** One JPEG, 320 px wide (height keeps the aspect). */
export function thumbnailArgs(input: string, output: string, atSeconds: number): string[] {
  return [
    '-y',
    '-v',
    'error',
    ...(atSeconds > 0 ? ['-ss', atSeconds.toFixed(3)] : []),
    '-i',
    input,
    '-frames:v',
    '1',
    '-vf',
    "scale='min(320,iw)':-2",
    '-q:v',
    '4',
    output,
  ]
}
