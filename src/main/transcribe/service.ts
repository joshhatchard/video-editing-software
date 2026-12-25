import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Transcript, type MediaAsset, type TranscribeProgress } from '@shared/schema'
import { AbortError, createLimiter, parseFfmpegTime, runTool } from '../media/ffmpeg'
import type { Transcriber } from './types'

export interface TranscribeServiceDeps {
  ffmpeg: string
  transcriber: Transcriber
  /** Finished transcripts are cached here per file version + model + language. */
  cacheDir: string
  emit?: (p: TranscribeProgress) => void
}

export interface TranscribeService {
  run(asset: MediaAsset, opts?: { language?: string }): Promise<Transcript>
  cancel(mediaId: string): Promise<void>
}

/** 16 kHz mono 16-bit WAV: what Whisper expects. Only the first audio stream; video ignored. */
export const extractAudioArgs = (input: string, output: string): string[] => [
  '-y',
  '-v',
  'error',
  '-stats_period',
  '0.5',
  '-stats',
  '-i',
  input,
  '-map',
  '0:a:0',
  '-vn',
  '-ac',
  '1',
  '-ar',
  '16000',
  '-c:a',
  'pcm_s16le',
  output,
]

/**
 * Overall progress across stages, so one bar can move forward smoothly:
 * extracting 0–5 %, loading the model 5–20 % (only slow the first time, while downloading), transcribing 20–100 %.
 */
export function overallProgress(stage: TranscribeProgress['stage'], fraction: number): number {
  const f = Math.min(1, Math.max(0, fraction))
  switch (stage) {
    case 'extracting-audio':
      return 0.05 * f
    case 'loading-model':
      return 0.05 + 0.15 * f
    case 'transcribing':
      return 0.2 + 0.8 * f
    case 'done':
      return 1
    case 'failed':
      return 0
  }
}

export function createTranscribeService(deps: TranscribeServiceDeps): TranscribeService {
  const running = new Map<string, AbortController>()
  const one = createLimiter(1) // one model run at a time; ONNX already uses every core
  const emit = (p: TranscribeProgress): void =>
    deps.emit?.({ ...p, progress: overallProgress(p.stage, p.progress) })

  async function cachePath(asset: MediaAsset, language: string | undefined): Promise<string> {
    const st = await stat(asset.path)
    const key = createHash('sha1')
      .update(
        JSON.stringify([
          asset.path,
          st.size,
          Math.round(st.mtimeMs),
          deps.transcriber.id,
          deps.transcriber.cacheTag?.(language) ?? '',
          language ?? '',
        ]),
      )
      .digest('hex')
      .slice(0, 20)
    return join(deps.cacheDir, `${key}.json`)
  }

  return {
    async run(asset, opts = {}) {
      if (!asset.hasAudio) throw new Error(`${asset.name} has no audio to transcribe.`)
      if (running.has(asset.id)) throw new Error(`${asset.name} is already being transcribed.`)
      const ac = new AbortController()
      running.set(asset.id, ac)
      const mediaId = asset.id
      let work: string | null = null
      try {
        const cached = await cachePath(asset, opts.language)
        if (existsSync(cached)) {
          const t = Transcript.parse(JSON.parse(await readFile(cached, 'utf8')))
          emit({ mediaId, stage: 'done', progress: 1 })
          return { ...t, mediaId }
        }

        return await one(async () => {
          if (ac.signal.aborted) throw new AbortError()
          work = await mkdtemp(join(tmpdir(), 'cutroom-asr-'))
          const wav = join(work, 'audio.wav')
          emit({ mediaId, stage: 'extracting-audio', progress: 0 })
          await runTool(deps.ffmpeg, extractAudioArgs(asset.path, wav), {
            signal: ac.signal,
            onStderrLine: (line) => {
              const t = parseFfmpegTime(line)
              if (t !== null && asset.duration > 0) {
                emit({ mediaId, stage: 'extracting-audio', progress: t / asset.duration })
              }
            },
          })
          const transcript = await deps.transcriber.transcribe(wav, mediaId, {
            language: opts.language,
            signal: ac.signal,
            onProgress: emit,
          })
          const valid = Transcript.parse(transcript)
          await mkdir(deps.cacheDir, { recursive: true })
          const tmp = `${cached}.${process.pid}.tmp`
          await writeFile(tmp, JSON.stringify(valid))
          await rename(tmp, cached)
          emit({ mediaId, stage: 'done', progress: 1 })
          return valid
        })
      } catch (err) {
        const cancelled = err instanceof AbortError || ac.signal.aborted
        emit({
          mediaId,
          stage: 'failed',
          progress: 0,
          message: cancelled ? 'Cancelled' : (err as Error).message,
        })
        if (cancelled) throw new AbortError('Transcription cancelled')
        throw err
      } finally {
        running.delete(asset.id)
        if (work) await rm(work, { recursive: true, force: true })
      }
    },

    async cancel(mediaId) {
      running.get(mediaId)?.abort()
    },
  }
}
