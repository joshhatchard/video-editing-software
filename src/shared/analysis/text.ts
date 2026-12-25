import type { Word } from '../schema'

/** Spellings that should compare equal when looking for repeats ("gonna" said once, "going" the next time). */
const ALIASES: Record<string, string> = {
  gonna: 'going',
  wanna: 'want',
  gotta: 'got',
  cause: 'because',
  cuz: 'because',
  ok: 'okay',
  yep: 'yes',
  yeah: 'yes',
}

/** Lowercase, drop punctuation (keeping inner apostrophes), drop a trailing cut-off dash. */
export function normalizeWord(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^\p{L}\p{N}']+/gu, '')
    .replace(/^'+|'+$/g, '')
}

/** Normalized form used to compare two words for repetition. */
export function compareKey(text: string): string {
  const n = normalizeWord(text)
  return ALIASES[n] ?? n
}

/** "ummm" → "um", "uhhh" → "uh": hesitation sounds get spelled with any number of letters. */
export function collapseRepeats(s: string): string {
  return s.replace(/(\p{L})\1+/gu, '$1')
}

/** Whisper writes a word that was cut off mid-way as "th-" or "wh—". */
export function isCutOff(text: string): boolean {
  return /[\p{L}\p{N}]\s*[-–—]+\s*$/u.test(text.trim())
}

/** Ends a sentence or clause in the transcript text ("today," "show you." "so..."). */
export function endsClause(text: string): boolean {
  return /[.,!?;:…—–-]["')\]]*\s*$/u.test(text.trim())
}

export function endsSentence(text: string): boolean {
  return /[.!?…]["')\]]*\s*$/u.test(text.trim())
}

export function wordsText(words: readonly Word[], from: number, to: number): string {
  return words
    .slice(from, to)
    .map((w) => w.text.trim())
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** Short quoted excerpt for notes shown in the UI: first few words, with an ellipsis when cut. */
export function quote(words: readonly Word[], from: number, to: number, max = 6): string {
  const n = to - from
  const text = words
    .slice(from, from + Math.min(n, max))
    .map((w) => normalizeWord(w.text) || w.text.trim())
    .join(' ')
  return `"${text}${n > max ? ' …' : ''}"`
}
