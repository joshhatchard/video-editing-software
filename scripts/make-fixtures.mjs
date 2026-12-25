// Generates test media we own: an ffmpeg test pattern "talking head" stand-in with a tone, a meme-style clip,
// a music bed, and (when espeak-ng or macOS `say` is available) speech with deliberate fillers and a retake.
// Output: fixtures/generated/. Never commit generated media.
import { execFileSync } from 'node:child_process'
import { mkdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import ffmpegPath from 'ffmpeg-static'

const out = join(import.meta.dirname, '..', 'fixtures', 'generated')
mkdirSync(out, { recursive: true })
const ff = (...args) => execFileSync(ffmpegPath, ['-y', '-loglevel', 'error', ...args], { stdio: 'inherit' })

ff(
  '-f',
  'lavfi',
  '-i',
  'testsrc2=size=1080x1920:rate=30:duration=12',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=330:duration=12',
  '-shortest',
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  '-c:a',
  'aac',
  join(out, 'footage.mp4'),
)
ff(
  '-f',
  'lavfi',
  '-i',
  'mandelbrot=size=720x720:rate=30',
  '-t',
  '2',
  '-c:v',
  'libx264',
  '-pix_fmt',
  'yuv420p',
  join(out, 'meme.mp4'),
)
ff('-f', 'lavfi', '-i', 'sine=frequency=220:duration=20', '-af', 'volume=0.3', join(out, 'music.wav'))

const script =
  'So today I um want to show you. So today I want to show you my my new app. Uh, it is really fast.'
const speech = join(out, 'speech.wav')
const has = (bin) => {
  try {
    execFileSync(process.platform === 'win32' ? 'where' : 'which', [bin], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}
if (process.platform === 'darwin') {
  execFileSync('say', ['-o', join(out, 'speech.aiff'), script])
  ff('-i', join(out, 'speech.aiff'), speech)
} else if (has('espeak-ng')) {
  execFileSync('espeak-ng', ['-w', speech, script])
} else {
  console.warn('No TTS found (install espeak-ng); skipping speech.wav')
}
if (existsSync(speech)) {
  ff(
    '-f',
    'lavfi',
    '-i',
    'testsrc2=size=1080x1920:rate=30',
    '-i',
    speech,
    '-shortest',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    join(out, 'talking.mp4'),
  )
}
console.log(`Fixtures written to ${out}`)
