import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { TtsRequest, type TtsResult, type TtsVoice } from '@shared/schema'
import { readWavInfo } from '../media/wav'
import { engineFor, type EngineDeps } from './engines'
import type { TtsEngine } from './types'

/** Long scripts belong in several lines; also keeps Windows under its environment-variable size limit. */
export const MAX_TTS_CHARS = 5000

export interface TtsService {
  voices(): Promise<TtsVoice[]>
  speak(request: TtsRequest): Promise<TtsResult>
}

export interface TtsServiceDeps extends EngineDeps {
  platform: NodeJS.Platform
  /** Where finished voiceover WAVs are kept. */
  outDir: string
  engine?: TtsEngine
}

const ENGINE_HINT: Record<TtsVoice['engine'], string> = {
  'macos-say': 'macOS voices are in System Settings > Accessibility > Spoken Content.',
  'windows-sapi': 'Windows voices are in Settings > Time & language > Speech.',
  espeak: 'Install espeak-ng to get voices on Linux.',
}

/** Same text, voice and speed → same file, so previewing a line twice doesn't re-synthesize it. */
export function ttsFileName(engine: string, req: TtsRequest): string {
  const h = createHash('sha1')
    .update(JSON.stringify([engine, req.voiceId ?? '', req.rate ?? 0, req.text]))
    .digest('hex')
  return `voice-${h.slice(0, 16)}.wav`
}

export function createTtsService(deps: TtsServiceDeps): TtsService {
  const engine = deps.engine ?? engineFor(deps.platform, deps)
  let voiceList: Promise<TtsVoice[]> | null = null
  const inflight = new Map<string, Promise<TtsResult>>()

  const voices = (): Promise<TtsVoice[]> => {
    voiceList ??= engine.voices().catch((err: unknown) => {
      console.warn(`[tts] couldn't list ${engine.id} voices: ${(err as Error).message}`)
      voiceList = null // try again next time (e.g. espeak-ng installed later)
      return []
    })
    return voiceList
  }

  const durationOf = async (path: string): Promise<number> =>
    Math.round(readWavInfo(await readFile(path)).duration * 1000) / 1000

  return {
    voices,
    async speak(request) {
      const req = TtsRequest.parse({ ...request, text: request.text?.trim() })
      if (req.text.length > MAX_TTS_CHARS) {
        throw new Error(
          `Voiceover text is ${req.text.length} characters; split it into lines under ${MAX_TTS_CHARS}.`,
        )
      }
      if (req.voiceId) {
        const list = await voices()
        if (list.length && !list.some((v) => v.id === req.voiceId)) {
          throw new Error(
            `The voice "${req.voiceId}" isn't installed on this computer. ${ENGINE_HINT[engine.id]}`,
          )
        }
      }
      await mkdir(deps.outDir, { recursive: true })
      const outPath = join(deps.outDir, ttsFileName(engine.id, req))
      if (existsSync(outPath)) return { path: outPath, duration: await durationOf(outPath) }

      let job = inflight.get(outPath)
      if (!job) {
        job = (async () => {
          const part = outPath.replace(/\.wav$/, `.${process.pid}.part.wav`)
          try {
            await engine.synthesize(req, part)
          } catch (err) {
            await rm(part, { force: true })
            throw new Error(`Couldn't make the voiceover with ${engine.id}: ${(err as Error).message}`, {
              cause: err,
            })
          }
          await rename(part, outPath)
          return { path: outPath, duration: await durationOf(outPath) }
        })().finally(() => inflight.delete(outPath))
        inflight.set(outPath, job)
      }
      return job
    },
  }
}
