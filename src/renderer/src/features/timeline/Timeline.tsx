import { useEditor } from '../../store/editor'
import { clipEnd } from '@shared/engine'

/** WS2 owns this folder. Shell placeholder: one row per track with clip blocks. */
export function Timeline() {
  const project = useEditor((s) => s.project)
  const zoom = useEditor((s) => s.zoom)
  return (
    <div className="h-full overflow-auto bg-panel" data-testid="timeline">
      {project.tracks.map((t) => (
        <div key={t.id} className="flex h-10 items-center border-b border-line">
          <div className="w-28 shrink-0 px-3 text-xs text-muted">{t.name}</div>
          <div className="relative h-8 flex-1">
            {t.clips.map((c) => (
              <div
                key={c.id}
                className="absolute top-0 h-8 truncate rounded bg-accent/60 px-1 text-[10px] leading-8"
                style={{ left: c.start * zoom, width: (clipEnd(c) - c.start) * zoom }}
              >
                {c.label ?? (c.type === 'text' ? c.text : c.mediaId)}
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}
