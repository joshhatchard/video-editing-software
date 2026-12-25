import type { AiAdapter } from './types'
import type { AiReply } from '@shared/ai/prompt'
import { mainTrack } from '@shared/engine/timeline'

/**
 * Deterministic adapter for tests and for running the app without any AI installed.
 * It cuts every suggestion the analysis produced and adds the brief as a headline.
 */
export const mockAdapter: AiAdapter = {
  id: 'mock',
  label: 'Mock (offline)',
  detect: async () => ({ id: 'mock', label: 'Mock (offline)', available: true }),
  run: async (ctx): Promise<AiReply> => {
    const cuts = ctx.analysis
      .flatMap((a) => a.suggestions)
      .map((s) => ({
        op: 'cutSource' as const,
        mediaId: s.mediaId,
        sourceStart: s.sourceStart,
        sourceEnd: s.sourceEnd,
        cause: s.reason,
        reason: s.note ?? s.reason,
      }))
    const main = mainTrack(ctx.project)
    const length = main?.clips.reduce((n, c) => Math.max(n, c.start + c.duration), 0) ?? 0
    const headline =
      ctx.project.brief && length > 0
        ? [
            {
              op: 'addText' as const,
              text: ctx.project.brief,
              start: 0,
              duration: length,
              role: 'headline' as const,
              reason: 'Your caption as the headline',
            },
          ]
        : []
    const ops = [...cuts, ...headline]
    return {
      message: ops.length ? `Made ${ops.length} edits.` : 'Nothing to change yet.',
      editList: ops.length ? { summary: `${cuts.length} cuts, headline added`, ops } : null,
    }
  },
}
