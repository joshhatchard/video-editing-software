import { useState, type DragEvent } from 'react'
import { Film, ImagePlus, Music, Plus, Trash2 } from 'lucide-react'
import type { MediaAsset, MediaRole } from '@shared/schema'
import { Button } from '../../components/ui/button'
import { api } from '../../lib/api'
import { cn } from '../../lib/utils'
import { useEditor } from '../../store/editor'
import { hasMediaDrag, setMediaDrag } from './dnd'
import { placeAtPlayhead, useImportMedia } from './hooks'
import {
  droppedPaths,
  formatDuration,
  groupByRole,
  groupDroppedPaths,
  removeUnusedAsset,
  ROLE_LABEL,
  usedMediaIds,
} from './mediaLogic'
import { Thumb } from './Thumb'

const IMPORTS: { role: MediaRole; label: string; title: string; icon: typeof Film }[] = [
  { role: 'footage', label: 'Footage', title: 'Import footage', icon: Film },
  { role: 'broll', label: 'B-roll', title: 'Import b-roll or pictures', icon: ImagePlus },
  { role: 'music', label: 'Music', title: 'Import music', icon: Music },
]

/** Everything imported into this reel, grouped by what it is for. */
export function ProjectMediaPanel() {
  const project = useEditor((s) => s.project)
  const { busy, error, setError, importPaths, pickAndImport } = useImportMedia()
  const [over, setOver] = useState(false)
  const used = usedMediaIds(project)
  const groups = groupByRole(project.media)

  const onDrop = async (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    if (hasMediaDrag(e.dataTransfer)) return // a bin item dropped back on the bin
    const paths = droppedPaths(Array.from(e.dataTransfer.files), api?.files?.pathFor)
    if (!paths.length) {
      setError("Those files couldn't be read. Try the buttons above.")
      return
    }
    const byRole = groupDroppedPaths(paths)
    for (const [role, list] of Object.entries(byRole)) await importPaths(list, role as MediaRole)
  }

  const place = (asset: MediaAsset) => {
    const err = placeAtPlayhead(asset, `Add ${asset.name}`)
    setError(err)
  }
  const remove = (asset: MediaAsset) => {
    const { project: p, replace } = useEditor.getState()
    replace(removeUnusedAsset(p, asset.id), `Remove ${asset.name}`)
  }

  return (
    <div
      className={cn('flex min-h-0 flex-1 flex-col', over && 'bg-accent/10')}
      onDragOver={(e) => {
        if (!Array.from(e.dataTransfer.types).includes('Files')) return
        e.preventDefault()
        setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => void onDrop(e)}
      data-testid="project-media"
    >
      <div className="@container grid grid-cols-3 gap-1">
        {IMPORTS.map(({ role, label, title, icon: Icon }) => (
          <Button
            key={role}
            variant="outline"
            size="sm"
            className="min-w-0 px-1.5"
            title={title}
            disabled={busy}
            onClick={() => void pickAndImport(role, title)}
          >
            <Icon size={14} className="hidden shrink-0 @[230px]:block" />
            {label}
          </Button>
        ))}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-xs text-accent-2">
          {error}
        </p>
      )}
      {busy && <p className="mt-2 text-xs text-muted">Importing…</p>}
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto">
        {groups.length === 0 ? (
          <p className="mt-6 text-center text-sm text-muted">Drop footage here, or use the buttons above.</p>
        ) : (
          groups.map((g) => (
            <section key={g.role} className="mb-3">
              <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
                {ROLE_LABEL[g.role]}
              </h3>
              <ul className="space-y-1">
                {g.items.map((m) => (
                  <li
                    key={m.id}
                    draggable
                    onDragStart={(e) =>
                      setMediaDrag(e.dataTransfer, { source: 'project', mediaId: m.id, name: m.name })
                    }
                    title="Drag onto the timeline, or press + to add at the playhead"
                    className="group flex cursor-grab items-center gap-2 rounded p-1 hover:bg-panel-2"
                  >
                    <Thumb path={m.thumbnailPath} kind={m.kind} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm" title={m.path}>
                        {m.name}
                      </div>
                      <div className="text-xs text-muted">
                        {formatDuration(m.duration)}
                        {used.has(m.id) ? ' · in edit' : ''}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Add ${m.name} at playhead`}
                      onClick={() => place(m)}
                    >
                      <Plus size={14} />
                    </Button>
                    {!used.has(m.id) && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${m.name}`}
                        onClick={() => remove(m)}
                      >
                        <Trash2 size={14} />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>
    </div>
  )
}
