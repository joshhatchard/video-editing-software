import { readFile } from 'node:fs/promises'
import type { Transcript, TranscribeProgress, Word } from '@shared/schema'
import { AbortError } from '../media/ffmpeg'
import { readWavSamples } from '../media/wav'
import { isSilent, planChunks } from './chunks'
import type { Transcriber } from './types'
import { buildSegments, toWords, type AsrWordChunk } from './words'

/** What we need from a transformers.js ASR pipeline. */
export type AsrPipeline = (
  audio: Float32Array,
  opts: Record<string, unknown>,
) => Promise<{ text: string; chunks?: AsrWordChunk[] }>

export type LoadPipeline = (model: string, onProgress: (fraction: number) => void) => Promise<AsrPipeline>

export interface WhisperOptions {
  load?: LoadPipeline
  /** Folder for downloaded models (app user data). */
  cacheDir?: string
  /** Override the model id (env CUTROOM_WHISPER_MODEL). */
  model?: string
}

/**
 * English-only models are more accurate for English, which is the default. Any other language uses the
 * multilingual model. "base" (~150 MB on first run) is the sweet spot for speed vs accuracy on a laptop CPU.
 */
export function modelFor(
  language: string | undefined,
  override?: string,
): { model: string; multilingual: boolean } {
  if (override) return { model: override, multilingual: !/\.en(\b|_)/.test(override) }
  const english = !language || /^en(\b|-|_)/i.test(language)
  return english
    ? { model: 'Xenova/whisper-base.en', multilingual: false }
    : { model: 'Xenova/whisper-base', multilingual: true }
}

/** Loads @huggingface/transformers only when first needed (it's big and pulls in onnxruntime). */
export function transformersLoader(cacheDir?: string): LoadPipeline {
  return async (model, onProgress) => {
    const t = await import('@huggingface/transformers')
    if (cacheDir) t.env.cacheDir = cacheDir
    const files = new Map<string, number>()
    const pipe = await t.pipeline('automatic-speech-recognition', model, {
      device: 'cpu',
      progress_callback: (p: { status?: string; file?: string; progress?: number }) => {
        if (p.status === 'progress' && p.file && typeof p.progress === 'number') {
          files.set(p.file, p.progress / 100)
          onProgress([...files.values()].reduce((a, b) => a + b, 0) / files.size)
        }
      },
    })
    return pipe as unknown as AsrPipeline
  }
}

/**
 * Local Whisper (transformers.js, ONNX runtime on CPU) with word timings. Audio is split at quiet points into
 * ≤28 s chunks; silent chunks are skipped (no invented words). Cancel takes effect between chunks.
 * Fillers: Whisper often leaves "um"/"uh" out; any it does write are kept as words. WS5 also looks at
 * unexplained voiced gaps between words.
 */
export class WhisperTranscriber implements Transcriber {
  readonly id = 'whisper'
  private readonly load: LoadPipeline
  private readonly pipelines = new Map<string, Promise<AsrPipeline>>()

  constructor(private readonly opts: WhisperOptions = {}) {
    this.load = opts.load ?? transformersLoader(opts.cacheDir)
  }

  cacheTag(language?: string): string {
    return modelFor(language, this.opts.model).model
  }

  private pipeline(model: string, onProgress: (f: number) => void): Promise<AsrPipeline> {
    let p = this.pipelines.get(model)
    if (!p) {
      p = this.load(model, onProgress)
      p.catch(() => this.pipelines.delete(model)) // let a failed download be retried
      this.pipelines.set(model, p)
    }
    return p
  }

  async transcribe(
    audioWavPath: string,
    mediaId: string,
    opts: { language?: string; signal?: AbortSignal; onProgress?: (p: TranscribeProgress) => void },
  ): Promise<Transcript> {
    const report = (stage: TranscribeProgress['stage'], progress: number, message?: string): void =>
      opts.onProgress?.({ mediaId, stage, progress: Math.min(1, Math.max(0, progress)), message })
    const check = (): void => {
      if (opts.signal?.aborted) throw new AbortError()
    }

    const { samples, sampleRate } = readWavSamples(await readFile(audioWavPath))
    if (sampleRate !== 16000) throw new Error(`Whisper needs 16 kHz audio, got ${sampleRate} Hz`)
    const { model, multilingual } = modelFor(opts.language, this.opts.model)

    report('loading-model', 0, model)
    const asr = await this.pipeline(model, (f) => report('loading-model', f, model))
    check()

    const chunks = planChunks(samples, sampleRate)
    const words: Word[] = []
    report('transcribing', 0)
    for (let i = 0; i < chunks.length; i++) {
      check()
      const c = chunks[i]!
      if (!isSilent(samples, c)) {
        const out = await asr(samples.subarray(c.start, c.end), {
          return_timestamps: 'word',
          ...(multilingual
            ? { task: 'transcribe', ...(opts.language ? { language: opts.language } : {}) }
            : {}),
        })
        words.push(...toWords(out.chunks ?? [], c.start / sampleRate, (c.end - c.start) / sampleRate))
      }
      report('transcribing', (i + 1) / chunks.length)
    }
    check()
    return {
      mediaId,
      language: opts.language ?? 'en',
      model,
      words,
      segments: buildSegments(words),
      createdAt: new Date().toISOString(),
    }
  }
}
