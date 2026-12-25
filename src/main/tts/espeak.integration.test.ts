import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { tempDir, testFfmpeg } from '../media/testMedia'
import { createTtsService } from './service'

const hasEspeak = (() => {
  try {
    execFileSync('espeak-ng', ['--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

// Runs wherever espeak-ng is installed (Linux dev boxes, CI if it installs espeak-ng). Skipped otherwise.
describe.skipIf(!hasEspeak)('espeak-ng end to end', { timeout: 30_000 }, () => {
  it('lists voices and speaks a line into a WAV with a real duration', async () => {
    const tts = createTtsService({ platform: 'linux', ffmpeg: testFfmpeg, outDir: join(tempDir(), 'tts') })
    const voices = await tts.voices()
    expect(voices.some((v) => v.id === 'en-us')).toBe(true)
    const r = await tts.speak({ text: 'Wait for it. This app is really fast.', voiceId: 'en-us', rate: 190 })
    expect(r.path).toMatch(/\.wav$/)
    expect(r.duration).toBeGreaterThan(1)
    expect(r.duration).toBeLessThan(6)
  })
})
