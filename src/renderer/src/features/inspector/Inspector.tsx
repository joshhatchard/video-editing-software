import { useEditor } from '../../store/editor'

/** WS8 owns this folder (clip, text, caption, transition properties). */
export function Inspector() {
  const selected = useEditor((s) => s.selectedClipIds)
  return (
    <div className="h-full p-3" data-testid="inspector">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Inspector</div>
      <p className="text-sm text-muted">
        {selected.length ? `${selected.length} selected` : 'Select a clip to edit it.'}
      </p>
    </div>
  )
}
