// Test helper: generates tiny media files with ffmpeg's own test sources (lavfi), so tests never need downloaded clips.
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import ffprobeStatic from 'ffprobe-static'

export const testFfmpeg = ffmpegStatic as unknown as string
export const testFfprobe = ffprobeStatic.path

export const tempDir = (prefix = 'cutroom-test-'): string => mkdtempSync(join(tmpdir(), prefix))

export function makeMedia(out: string, args: string[]): string {
  execFileSync(testFfmpeg, ['-y', '-loglevel', 'error', ...args, out])
  return out
}

/** A video with a tone. `size` like '180x320'. */
export const makeVideo = (
  out: string,
  size = '180x320',
  seconds = 1,
  codecArgs = ['-c:v', 'libx264'],
): string =>
  makeMedia(out, [
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=${size}:rate=30:duration=${seconds}`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:duration=${seconds}`,
    '-shortest',
    ...codecArgs,
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
  ])

export const makeTone = (out: string, seconds = 1, volume = 1): string =>
  makeMedia(out, ['-f', 'lavfi', '-i', `sine=frequency=440:duration=${seconds}`, '-af', `volume=${volume}`])

export const makeImage = (out: string, size = '64x48'): string =>
  makeMedia(out, ['-f', 'lavfi', '-i', `testsrc2=size=${size}:duration=1`, '-frames:v', '1'])
