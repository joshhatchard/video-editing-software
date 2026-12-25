import type { Transcript, Word } from '../schema'

/**
 * Build a hand-written transcript from a script. Each word lasts `wordLen` seconds with `gap` between
 * words. Pause markers set the gap before the next word: `[1.2]` is a 1.2 s pause. Punctuation stays on
 * the word, as Whisper writes it ("today," "set-").
 *
 *   speak('[0.8] so today um I- I think [1.0] okay.')
 */
export function speak(
  script: string,
  opts: { mediaId?: string; start?: number; wordLen?: number; gap?: number } = {},
): Transcript {
  const wordLen = opts.wordLen ?? 0.3
  const gap = opts.gap ?? 0.08
  let t = opts.start ?? 0
  let pendingPause: number | null = null
  const words: Word[] = []
  for (const tok of script.trim().split(/\s+/)) {
    const pause = /^\[(\d+(?:\.\d+)?)\]$/.exec(tok)
    if (pause) {
      pendingPause = (pendingPause ?? 0) + Number(pause[1])
      continue
    }
    if (words.length) t += pendingPause ?? gap
    else if (pendingPause !== null) t += pendingPause
    pendingPause = null
    const start = Math.round(t * 1000) / 1000
    t = start + wordLen
    words.push({ text: tok, start, end: Math.round(t * 1000) / 1000, confidence: 0.95 })
  }
  return {
    mediaId: opts.mediaId ?? 'med_a',
    language: 'en',
    model: 'hand-written',
    words,
    segments: words.length
      ? [
          {
            start: words[0]!.start,
            end: words[words.length - 1]!.end,
            text: script,
            wordStart: 0,
            wordEnd: words.length,
          },
        ]
      : [],
    createdAt: '2026-01-01T00:00:00.000Z',
  }
}

/** Text of the words that survive a set of cuts (a word survives if its middle isn't cut). */
export function keptText(t: Transcript, cuts: readonly { sourceStart: number; sourceEnd: number }[]): string {
  return t.words
    .filter((w) => {
      const mid = (w.start + w.end) / 2
      return !cuts.some((c) => mid > c.sourceStart && mid < c.sourceEnd)
    })
    .map((w) => w.text)
    .join(' ')
}

/** True if any cut touches any part of a word that survives. */
export function clipsKeptWords(
  t: Transcript,
  cuts: readonly { sourceStart: number; sourceEnd: number }[],
): boolean {
  const kept = t.words.filter((w) => {
    const mid = (w.start + w.end) / 2
    return !cuts.some((c) => mid > c.sourceStart && mid < c.sourceEnd)
  })
  return kept.some((w) => cuts.some((c) => c.sourceStart < w.end && c.sourceEnd > w.start))
}
