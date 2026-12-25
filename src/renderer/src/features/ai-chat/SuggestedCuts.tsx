import { Loader2, Scissors, Search } from 'lucide-react'
import { time } from '@shared/ai/describe'
import type { CutReason } from '@shared/schema'
import { Button } from '../../components/ui/button'
import { useEditor } from '../../store/editor'
import { ReviewList } from './ReviewList'
import { useAiChat } from './useAiChat'
import {
  pendingSuggestions,
  REASON_LABEL,
  timelineTime,
  useSuggestedCuts,
  wordsInCut,
} from './useSuggestedCuts'

/**
 * Suggested cuts from the analysis (pauses, fillers, stutters, retakes, dead air), each with its reason.
 * Tick the ones to keep out, then apply them all as one edit (one undo step). Clicking a row jumps there.
 */
export function SuggestedCuts() {
  const project = useEditor((s) => s.project)
  const setTime = useEditor((s) => s.setTime)
  const {
    status,
    progress,
    error,
    suggestions: all,
    accepted,
    basedOn,
    lastAppliedId,
    find,
    toggle,
    setMany,
    apply,
  } = useSuggestedCuts()
  // Only cuts whose footage is still on the main track; ones the user already cut by hand drop out.
  const suggestions = pendingSuggestions(project, all)
  const turns = useAiChat((s) => s.turns)
  const undo = useAiChat((s) => s.undo)
  const lastTurn = lastAppliedId ? turns[lastAppliedId] : undefined

  const chosen = suggestions.filter((s) => accepted[s.id])
  const saves = chosen.reduce((n, s) => n + (s.sourceEnd - s.sourceStart), 0)
  const byReason = new Map<CutReason, string[]>()
  for (const s of suggestions) byReason.set(s.reason, [...(byReason.get(s.reason) ?? []), s.id])
  const stale = basedOn !== undefined && basedOn !== project

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2 text-sm" data-testid="suggested-cuts">
      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => void find()} disabled={status === 'loading'}>
          {status === 'loading' ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
          {suggestions.length || lastTurn ? 'Find again' : 'Find cuts'}
        </Button>
        {status === 'loading' && <span className="min-w-0 truncate text-xs text-muted">{progress}</span>}
      </div>
      {error && <p className="text-xs text-amber-300">{error}</p>}
      {stale && suggestions.length > 0 && (
        <p className="text-xs text-muted">
          The edit changed since these were found. Find again to be sure they still fit.
        </p>
      )}

      {byReason.size > 1 && (
        <div className="flex flex-wrap gap-1" aria-label="Pick by kind">
          {[...byReason].map(([reason, ids]) => {
            const on = ids.every((id) => accepted[id])
            return (
              <button
                key={reason}
                type="button"
                className={`rounded-full border px-2 py-0.5 text-xs ${on ? 'border-accent bg-accent/20' : 'border-line text-muted'}`}
                onClick={() => setMany(ids, !on)}
                aria-pressed={on}
              >
                {REASON_LABEL[reason]} · {ids.length}
              </button>
            )
          })}
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto">
        {status === 'idle' && suggestions.length === 0 && !lastTurn && (
          <p className="text-muted">
            Find pauses, ums, stutters and repeated lines in your footage, then choose which to cut.
          </p>
        )}
        {status === 'ready' && suggestions.length === 0 && !lastTurn && (
          <p className="text-muted">Nothing to cut. Your footage is already tight.</p>
        )}
        <ul className="space-y-1">
          {suggestions.map((s) => {
            const at = timelineTime(project, s)
            const words = wordsInCut(project, s)
            return (
              <li key={s.id} className="flex items-start gap-2 rounded px-1 py-1 hover:bg-panel-2">
                <input
                  type="checkbox"
                  className="mt-1 accent-[var(--color-accent)]"
                  checked={!!accepted[s.id]}
                  onChange={() => toggle(s.id)}
                  aria-label={`Cut ${REASON_LABEL[s.reason]} at ${at === undefined ? '?' : time(at)}`}
                />
                <button
                  type="button"
                  className="min-w-0 flex-1 text-left"
                  onClick={() => at !== undefined && setTime(at)}
                  title="Jump here"
                >
                  <span className="flex items-baseline gap-1.5">
                    <span className="font-medium">{REASON_LABEL[s.reason]}</span>
                    <span className="text-xs text-muted">
                      {at === undefined ? '' : time(at)} · {(s.sourceEnd - s.sourceStart).toFixed(1)}s
                    </span>
                    {s.confidence < 0.6 && <span className="text-xs text-amber-300">unsure</span>}
                  </span>
                  {(s.note || words) && (
                    <span className="block truncate text-xs text-muted">{s.note ?? `“${words}”`}</span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
        {lastTurn && lastAppliedId && (
          <ReviewList turn={lastTurn} project={project} onUndo={() => undo(lastAppliedId)} />
        )}
      </div>

      {suggestions.length > 0 && (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setMany(
                suggestions.map((s) => s.id),
                true,
              )
            }
          >
            All
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              setMany(
                suggestions.map((s) => s.id),
                false,
              )
            }
          >
            None
          </Button>
          <Button className="ml-auto" size="sm" onClick={apply} disabled={chosen.length === 0}>
            <Scissors size={13} /> Cut {chosen.length} ({saves.toFixed(1)}s)
          </Button>
        </div>
      )}
    </div>
  )
}
