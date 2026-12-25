import { useState } from 'react'
import { Check, ChevronDown, ChevronRight, CircleAlert, Undo2 } from 'lucide-react'
import { describeOp } from '@shared/ai/describe'
import type { Project } from '@shared/schema'
import { Button } from '../../components/ui/button'
import type { AppliedTurn } from './useAiChat'

/**
 * Every change the AI made, one line each with its reason, plus anything that failed.
 * Undo takes the whole turn back in one step, while nothing else has changed since.
 */
export function ReviewList({
  turn,
  project,
  onUndo,
}: {
  turn: AppliedTurn
  project: Project
  onUndo: () => void
}) {
  const [open, setOpen] = useState(true)
  const failed = turn.results.filter((r) => !r.ok).length + turn.problems.length
  const canUndo = !turn.undone && project === turn.after
  return (
    <div className="mt-2 rounded-md border border-line bg-panel-2/60" data-testid="ai-review">
      <div className="flex items-center gap-1 px-2 py-1.5">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-1 text-left text-xs text-muted hover:text-fg"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
        >
          {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
          <span className="truncate">
            {turn.editList.summary || `${turn.editList.ops.length} changes`}
            {failed > 0 && ` · ${failed} skipped`}
          </span>
        </button>
        {turn.undone ? (
          <span className="text-xs text-muted">Undone</span>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            onClick={onUndo}
            disabled={!canUndo}
            title={
              canUndo
                ? 'Undo everything from this edit'
                : 'You changed things since; use the main Undo instead'
            }
          >
            <Undo2 size={13} /> Undo
          </Button>
        )}
      </div>
      {open && (
        <ul className="max-h-56 space-y-1 overflow-auto border-t border-line px-2 py-1.5 text-xs">
          {turn.editList.ops.map((op, i) => {
            const r = turn.results[i]
            const ok = r?.ok !== false
            return (
              <li key={i} className={`flex gap-1.5 ${turn.undone ? 'opacity-50' : ''}`}>
                {ok ? (
                  <Check size={13} className="mt-0.5 shrink-0 text-emerald-400" aria-label="applied" />
                ) : (
                  <CircleAlert size={13} className="mt-0.5 shrink-0 text-amber-400" aria-label="skipped" />
                )}
                <span className="min-w-0">
                  <span className="text-fg">{describeOp(op, project)}</span>
                  {op.reason && <span className="block text-muted">{op.reason}</span>}
                  {!ok && r?.error && <span className="block text-amber-400">Skipped: {r.error}</span>}
                </span>
              </li>
            )
          })}
          {turn.problems.map((p) => (
            <li key={`p${p.index}`} className="flex gap-1.5">
              <CircleAlert size={13} className="mt-0.5 shrink-0 text-amber-400" aria-label="skipped" />
              <span className="text-amber-400">
                Skipped a {p.op === 'addVoiceover' ? 'voiceover' : 'clip'}: {p.error}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
