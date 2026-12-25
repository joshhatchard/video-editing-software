import { useEditor } from '../../store/editor'

/** WS8 owns this folder (media bin + meme library). */
export function MediaBin() {
  const media = useEditor((s) => s.project.media)
  return (
    <div className="flex h-full flex-col p-3" data-testid="media-bin">
      <div className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Media</div>
      {media.length === 0 ? (
        <p className="text-sm text-muted">Drop footage here to start.</p>
      ) : (
        media.map((m) => (
          <div key={m.id} className="truncate text-sm">
            {m.name}
          </div>
        ))
      )}
    </div>
  )
}
