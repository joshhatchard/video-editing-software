import type { Transcript, TranscribeProgress } from '@shared/schema'

/**
 * Speech-to-text with WORD timings, run locally. Default plan: Whisper via @huggingface/transformers
 * (Apache-2.0, pure npm install, ONNX runtime) with return_timestamps:'word'. Swap freely behind this interface.
 */
export interface Transcriber {
  readonly id: string
  /** Extra cache key part (e.g. the model a language maps to), so changing models doesn't reuse old transcripts. */
  cacheTag?(language?: string): string
  transcribe(
    audioWavPath: string,
    mediaId: string,
    opts: { language?: string; signal?: AbortSignal; onProgress?: (p: TranscribeProgress) => void },
  ): Promise<Transcript>
}
