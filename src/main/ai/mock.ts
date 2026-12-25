import type { AiAdapter } from './types'
import type { AiContext, AiReply } from '@shared/ai/prompt'
import type { EditOp } from '@shared/schema'
import { mainTrack } from '@shared/engine/timeline'

/**
 * Deterministic adapter for tests and for running the app without any AI installed (CUTROOM_AI=mock).
 * It follows the presets roughly the way a real model would: cuts every analysis suggestion, turns on
 * word captions, adds the brief as the headline and drops a few meme cutaways from the library.
 */
export const mockAdapter: AiAdapter = {
  id: 'mock',
  label: 'Mock (offline)',
  detect: async () => ({ id: 'mock', label: 'Mock (offline)', available: true }),
  run: async (ctx, opts): Promise<AiReply> => {
    opts.onEvent({ type: 'status', requestId: opts.requestId, text: 'Mock editor working…' })
    return mockReply(ctx)
  },
}

export function mockReply(ctx: AiContext): AiReply {
  const preset = ctx.preset
  if (!preset && ctx.instruction.trim().endsWith('?')) {
    return {
      message: 'I am the offline mock editor, so I can only make edits, not answer questions.',
      editList: null,
    }
  }
  const doing = (...presets: NonNullable<AiContext['preset']>[]): boolean =>
    !preset || preset === 'auto' || presets.includes(preset)
  const ops: EditOp[] = []

  const cuts = mergeRanges(
    ctx.analysis.flatMap((a) => a.suggestions).map((s) => ({ ...s, start: s.sourceStart, end: s.sourceEnd })),
  )
  if (doing('tighten', 'retakes')) {
    for (const s of cuts) {
      ops.push({
        op: 'cutSource',
        mediaId: s.mediaId,
        sourceStart: s.start,
        sourceEnd: s.end,
        cause: s.reason,
        reason: s.note ?? `Cut ${s.reason.replace(/-/g, ' ')}`,
      })
    }
  }
  const cutSeconds = ops.reduce((n, o) => (o.op === 'cutSource' ? n + (o.sourceEnd - o.sourceStart) : n), 0)
  const main = mainTrack(ctx.project)
  const before = main?.clips.reduce((n, c) => Math.max(n, c.start + c.duration), 0) ?? 0
  const length = Math.max(0, before - cutSeconds)

  const hasTranscript = Object.keys(ctx.project.transcripts).length > 0
  if (doing('captions') && hasTranscript) {
    ops.push({
      op: 'setCaptions',
      enabled: true,
      mode: 'word',
      reason: 'Word-by-word captions keep people watching',
    })
  }

  if (doing() && ctx.project.brief && length > 0) {
    ops.push({
      op: 'addText',
      text: ctx.project.brief,
      start: 0,
      duration: length,
      role: 'headline',
      reason: 'Your caption as the headline',
    })
  }

  if (doing('memeify') && length > 4) {
    const memes = ctx.library.filter((l) => l.role === 'meme' || l.role === 'broll')
    let at = 3
    for (const item of memes.slice(0, Math.max(1, Math.floor(length / 8)))) {
      if (at + 0.6 > length) break
      const duration = Math.min(1.5, item.duration > 0 ? item.duration : 1.5, length - at)
      ops.push({
        op: 'insertMedia',
        libraryItemId: item.id,
        start: round(at),
        sourceIn: 0,
        duration: round(duration),
        placement: 'overlay',
        muteOriginal: false,
        reason: `Cutaway: ${item.name}`,
      })
      at += 7
    }
  }

  const count = (op: EditOp['op']): number => ops.filter((o) => o.op === op).length
  const parts = [
    count('cutSource') && `${count('cutSource')} cuts`,
    count('setCaptions') && 'captions',
    count('addText') && 'headline',
    count('insertMedia') && `${count('insertMedia')} meme${count('insertMedia') > 1 ? 's' : ''}`,
  ].filter(Boolean)
  return ops.length
    ? { message: `Made ${ops.length} edits.`, editList: { summary: parts.join(', '), ops } }
    : { message: 'Nothing to change yet. Add footage, then try again.', editList: null }
}

function mergeRanges<T extends { mediaId: string; start: number; end: number }>(list: T[]): T[] {
  const sorted = [...list].sort((a, b) => a.mediaId.localeCompare(b.mediaId) || a.start - b.start)
  const out: T[] = []
  for (const r of sorted) {
    const last = out.at(-1)
    if (last && last.mediaId === r.mediaId && r.start <= last.end) last.end = Math.max(last.end, r.end)
    else out.push({ ...r })
  }
  return out
}

const round = (n: number): number => Math.round(n * 1000) / 1000
