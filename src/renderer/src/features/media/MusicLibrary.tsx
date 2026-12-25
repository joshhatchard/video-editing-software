import { useEffect, useMemo, useState } from 'react'
import { Library, Pencil, Plus, X } from 'lucide-react'
import type { LibraryItem } from '@shared/schema'
import { Button } from '../../components/ui/button'
import { api } from '../../lib/api'
import { cn } from '../../lib/utils'
import { useEditor } from '../../store/editor'
import { setMediaDrag } from './dnd'
import { errorText, placeAtPlayhead } from './hooks'
import {
  addAssets,
  filtersFor,
  formatDuration,
  MOOD_SUGGESTIONS,
  musicFacets,
  musicSummary,
} from './mediaLogic'

/**
 * Tracks the user keeps for every reel. Cutroom measures each track's tempo when it's added ("124 bpm", "upbeat");
 * moods like chill or hype are one tap to add.
 */
export function MusicLibrary() {
  const [items, setItems] = useState<LibraryItem[]>([])
  const [filter, setFilter] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    api.library.list({ role: 'music' }).then(
      (list) => alive && setItems(list),
      (err: unknown) => alive && setError(errorText(err)),
    )
    return () => {
      alive = false
    }
  }, [])

  const facets = useMemo(() => musicFacets(items), [items])
  const shown = filter ? items.filter((i) => i.tags.includes(filter)) : items

  const add = async () => {
    setError(null)
    try {
      const paths = await api.app.openFiles({
        title: 'Add music to your library',
        filters: filtersFor('music'),
        multi: true,
      })
      if (!paths.length) return
      setBusy(true)
      const added = await api.library.add(paths, { role: 'music' })
      if (!added.length) setError("Those files couldn't be read as audio.")
      setItems(await api.library.list({ role: 'music' }))
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const use = async (item: LibraryItem) => {
    setError(null)
    try {
      const asset = await api.library.toAsset(item.id)
      const { project, replace } = useEditor.getState()
      const next = addAssets(project, [asset])
      const media =
        next.added[0] ?? project.media.find((m) => m.path === asset.path && m.role === asset.role)!
      if (next.added.length) replace(next.project, `Import ${asset.name}`)
      setError(placeAtPlayhead(media, `Add music ${asset.name}`))
    } catch (err) {
      setError(errorText(err))
    }
  }

  const saveTags = async (item: LibraryItem, tags: string[]) => {
    try {
      const next = await api.library.update(item.id, { tags })
      setItems((list) => list.map((i) => (i.id === item.id ? next : i)))
      setEditing(null)
    } catch (err) {
      setError(errorText(err))
    }
  }

  const chips = [...facets.tempo, ...facets.moods].slice(0, 10)
  return (
    <section data-testid="music-library">
      <div className="mb-1 flex items-center">
        <h3 className="text-[11px] font-semibold uppercase tracking-wide text-muted">Your music library</h3>
        <Button variant="outline" size="sm" className="ml-auto" disabled={busy} onClick={() => void add()}>
          <Library size={14} />
          Add
        </Button>
      </div>
      {chips.length > 0 && (
        <div className="mb-1 flex flex-wrap gap-1" aria-label="Filter music">
          {chips.map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={filter === t}
              onClick={() => setFilter(filter === t ? null : t)}
              className={cn(
                'rounded-full border border-line px-2 py-0.5 text-xs',
                filter === t ? 'border-accent bg-accent/20 text-fg' : 'text-muted hover:text-fg',
              )}
            >
              {t}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="mb-1 text-xs text-accent-2">
          {error}
        </p>
      )}
      {items.length === 0 ? (
        <p className="text-xs text-muted">
          Keep tracks you reuse here. Cutroom reads each one&apos;s tempo for you.
        </p>
      ) : (
        <ul className="space-y-1">
          {shown.map((item) =>
            editing === item.id ? (
              <MoodEditor
                key={item.id}
                item={item}
                onSave={(tags) => void saveTags(item, tags)}
                onCancel={() => setEditing(null)}
              />
            ) : (
              <li
                key={item.id}
                draggable
                onDragStart={(e) =>
                  setMediaDrag(e.dataTransfer, { source: 'library', libraryItemId: item.id, name: item.name })
                }
                className="flex cursor-grab items-center gap-2 rounded p-1 hover:bg-panel-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm" title={item.path}>
                    {item.name}
                  </div>
                  <div className="truncate text-xs text-muted">
                    {[formatDuration(item.duration), musicSummary(item)].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Tag ${item.name}`}
                  onClick={() => setEditing(item.id)}
                >
                  <Pencil size={14} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Add ${item.name} under the edit`}
                  onClick={() => void use(item)}
                >
                  <Plus size={14} />
                </Button>
              </li>
            ),
          )}
        </ul>
      )}
    </section>
  )
}

function MoodEditor({
  item,
  onSave,
  onCancel,
}: {
  item: LibraryItem
  onSave: (tags: string[]) => void
  onCancel: () => void
}) {
  const [tags, setTags] = useState<string[]>(item.tags)
  const toggle = (t: string) => setTags((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]))
  return (
    <li className="space-y-1 rounded border border-line p-2" aria-label={`Tagging ${item.name}`}>
      <div className="flex items-center">
        <span className="min-w-0 flex-1 truncate text-sm">{item.name}</span>
        <Button variant="ghost" size="icon" aria-label="Cancel" onClick={onCancel}>
          <X size={14} />
        </Button>
      </div>
      <div className="flex flex-wrap gap-1" role="group" aria-label="Mood">
        {MOOD_SUGGESTIONS.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={tags.includes(m)}
            onClick={() => toggle(m)}
            className={cn(
              'rounded-full border px-2 py-0.5 text-xs',
              tags.includes(m)
                ? 'border-accent bg-accent/20 text-fg'
                : 'border-line text-muted hover:text-fg',
            )}
          >
            {m}
          </button>
        ))}
      </div>
      <div className="flex justify-end">
        <Button size="sm" onClick={() => onSave(tags)}>
          Save
        </Button>
      </div>
    </li>
  )
}
