import type { TtsRequest, TtsResult, TtsVoice } from '@shared/schema'

/** Free built-in voices only: macOS `say`, Windows SAPI via PowerShell System.Speech, espeak-ng on Linux (dev/CI). */
export interface TtsEngine {
  readonly id: TtsVoice['engine']
  voices(): Promise<TtsVoice[]>
  /** Writes a WAV/AIFF to outPath and returns its duration. */
  synthesize(req: TtsRequest, outPath: string): Promise<TtsResult>
}
