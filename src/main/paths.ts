import { app } from 'electron'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import ffmpegStatic from 'ffmpeg-static'
import ffprobeStatic from 'ffprobe-static'

/** Binaries live inside app.asar.unpacked when packaged. */
const unpacked = (p: string): string => p.replace('app.asar', 'app.asar.unpacked')

export const ffmpegPath = (): string => unpacked(ffmpegStatic as unknown as string)
export const ffprobePath = (): string => unpacked(ffprobeStatic.path)

/** App-owned folders under the user-data directory. */
export function dataDir(...parts: string[]): string {
  const dir = join(app.getPath('userData'), ...parts)
  mkdirSync(dir, { recursive: true })
  return dir
}
export const cacheDir = (...parts: string[]): string => dataDir('cache', ...parts)
