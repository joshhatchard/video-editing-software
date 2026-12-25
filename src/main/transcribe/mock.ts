import { readFile } from 'node:fs/promises'
import type { Transcript } from '@shared/schema'
import { readWavInfo } from '../media/wav'
import type { Transcriber } from './types'
import { buildSegments } from './words'

/** A take with a filler, a stutter and a retake, so analysis and captions have something real-looking to chew on. */
export const MOCK_SCRIPT =
  'So today I um want to show you. So today I want to show you my my new app. Uh, it is really fast.'

/**
 * Offline stand-in (CUTROOM_TRANSCRIBER=mock): spreads MOCK_SCRIPT evenly over the audio's length.
 * For e2e tests and UI work without downloading a model. Never used unless asked for.
 */
export class MockTranscriber implements Transcriber {
  readonly id = 'mock'
  async transcribe(audioWavPath: string, mediaId: string, opts: { language?: string }): Promise<Transcript> {
    const duration = Math.max(1, readWavInfo(await readFile(audioWavPath)).duration)
    const texts = MOCK_SCRIPT.split(' ')
    const step = duration / texts.length
    const words = texts.map((text, i) => ({
      text,
      start: Math.round(i * step * 1000) / 1000,
      end: Math.round((i * step + step * 0.8) * 1000) / 1000,
    }))
    return {
      mediaId,
      language: opts.language ?? 'en',
      model: 'mock',
      words,
      segments: buildSegments(words),
      createdAt: new Date().toISOString(),
    }
  }
}
