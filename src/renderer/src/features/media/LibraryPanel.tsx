import { useCallback, useEffect, useMemo, useState } from 'react'
import { Pencil, Plus, Search, Sparkles, Trash2, X } from 'lucide-react'
import type { LibraryItem, MediaRole } from '@shared/schema'
import { Button } from '../../components/ui/button'
import { api } from '../../lib/api'
import { cn } from '../../lib/utils'
import { useEditor } from '../../store/editor'
import { setMediaDrag } from './dnd'
import { errorText, placeAtPlayhead } from './hooks'
import { addAssets, filtersFor, formatDuration, parseTags, tagCounts } from './mediaLogic'
import { Thumb } from './Thumb'

const LIBRARY_ROLES: MediaRole[] = ['meme', 'broll', 'sfx', 'music']
const ROLE_NAMES: Record<string, string> = {
  meme: 'Meme',
  broll: 'B-roll',
  sfx: 'Sound effect',
  music: 'Music',
}

/**
 * The user's own meme library: clips on their computer, with tags and a description the AI reads to pick cutaways.
 * Nothing is downloaded.
 */
export function LibraryPanel() {
  const [all, setAll] = useState<LibraryItem[]>([])
  const [text, setText] = useState('')
  const [tag, setTag] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [tagging, setTagging] = useState<string[]>([])

  const reload = useCallback(async () => {
    try {
      setAll(await api.library.list())
    } catch (err) {
      setError(errorText(err))
    }
  }, [])
  useEffect(() => {
    let alive = true
    api.library.list().then(
      (items) => alive && setAll(items),
      (err: unknown) => alive && setError(errorText(err)),
    )
    return () => {
      alive = false
    }
  }, [])

  // Filter locally so typing is instant; the main process uses the same rules for the AI.
  // Music has its own list in the Audio tab.
  const clips = useMemo(() => all.filter((i) => i.role !== 'music'), [all])
  const shown = useMemo(() => filterItems(clips, text, tag), [clips, text, tag])
  const tags = useMemo(() => tagCounts(clips).slice(0, 12), [clips])
  const untagged = useMemo(() => clips.filter(needsTags), [clips])

  const addClips = async () => {
    setError(null)
    try {
      const paths = await api.app.openFiles({
        title: 'Add clips to your library',
        filters: filtersFor('meme'),
        multi: true,
      })
      if (!paths.length) return
      setBusy(true)
      const added = await api.library.add(paths, { role: 'meme', tags: tag ? [tag] : [] })
      if (!added.length) setError("Those files couldn't be read as video, audio or pictures.")
      await reload()
      if (added.length === 1) setEditing(added[0]!.id)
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
      setError(placeAtPlayhead(media, `Add ${asset.name}`))
      void reload()
    } catch (err) {
      setError(errorText(err))
    }
  }

  const save = async (
    id: string,
    patch: Partial<Pick<LibraryItem, 'name' | 'tags' | 'description' | 'role'>>,
  ) => {
    try {
      const next = await api.library.update(id, patch)
      setAll((items) => items.map((i) => (i.id === id ? next : i)))
      setEditing(null)
    } catch (err) {
      setError(errorText(err))
    }
  }

  /** Ask the AI to tag clips. Results merge in as they come back; the user's own words are kept. */
  const autoTag = async (ids: string[]) => {
    if (!ids.length) return
    setError(null)
    setTagging(ids)
    try {
      const updated = await api.library.autoTag(ids)
      const byId = new Map(updated.map((i) => [i.id, i]))
      setAll((items) => items.map((i) => byId.get(i.id) ?? i))
      if (updated.length < ids.length)
        setError(
          updated.length === 0
            ? "Couldn't tag those clips. Check the AI settings and try again."
            : `Tagged ${updated.length} of ${ids.length} clips.`,
        )
    } catch (err) {
      setError(errorText(err))
    } finally {
      setTagging([])
    }
  }

  const remove = async (item: LibraryItem) => {
    try {
      await api.library.remove(item.id)
      setAll((items) => items.filter((i) => i.id !== item.id))
    } catch (err) {
      setError(errorText(err))
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="meme-library">
      <div className="flex gap-1">
        <label className="flex min-w-0 flex-1 items-center gap-1 rounded-md border border-line px-2">
          <Search size={14} className="shrink-0 text-muted" />
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Search your clips"
            aria-label="Search your clips"
            className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
        </label>
        <Button size="sm" onClick={() => void addClips()} disabled={busy}>
          <Plus size={14} />
          Add
        </Button>
      </div>
      {untagged.length > 0 && (
        <Button
          variant="outline"
          size="sm"
          className="mt-2"
          disabled={tagging.length > 0}
          onClick={() => void autoTag(untagged.map((i) => i.id))}
        >
          <Sparkles size={14} />
          {tagging.length > 1
            ? `Tagging ${tagging.length} clips…`
            : `Tag ${untagged.length} untagged with AI`}
        </Button>
      )}
      {tags.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1" aria-label="Filter by tag">
          {tags.map((t) => (
            <button
              key={t.tag}
              type="button"
              onClick={() => setTag(tag === t.tag ? null : t.tag)}
              aria-pressed={tag === t.tag}
              className={cn(
                'rounded-full border border-line px-2 py-0.5 text-xs',
                tag === t.tag ? 'border-accent bg-accent/20 text-fg' : 'text-muted hover:text-fg',
              )}
            >
              {t.tag}
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-accent-2">
          {error}
        </p>
      )}
      <div className="mt-2 min-h-0 flex-1 overflow-y-auto">
        {clips.length === 0 ? (
          <p className="mt-6 text-center text-sm text-muted">
            Add reaction clips from your computer. Tag them and the AI can drop them in after a punchline.
          </p>
        ) : shown.length === 0 ? (
          <p className="mt-6 text-center text-sm text-muted">No clips match.</p>
        ) : (
          <ul className="space-y-1">
            {shown.map((item) =>
              editing === item.id ? (
                <LibraryItemEditor
                  key={item.id}
                  item={item}
                  onSave={save}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <li
                  key={item.id}
                  draggable
                  onDragStart={(e) =>
                    setMediaDrag(e.dataTransfer, {
                      source: 'library',
                      libraryItemId: item.id,
                      name: item.name,
                    })
                  }
                  className="group flex cursor-grab items-start gap-2 rounded p-1 hover:bg-panel-2"
                >
                  <Thumb path={item.thumbnailPath} kind={item.kind} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm" title={item.path}>
                      {item.name}
                    </div>
                    <div className="truncate text-xs text-muted" title={item.description}>
                      {formatDuration(item.duration)}
                      {item.description ? ` · ${item.description}` : ' · no description yet'}
                    </div>
                    {item.tags.length > 0 && (
                      <div className="mt-0.5 truncate text-[11px] text-muted">
                        {item.tags.map((t) => `#${t}`).join(' ')}
                      </div>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Add ${item.name} at playhead`}
                    onClick={() => void use(item)}
                  >
                    <Plus size={14} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Tag ${item.name} with AI`}
                    disabled={tagging.includes(item.id)}
                    onClick={() => void autoTag([item.id])}
                  >
                    <Sparkles size={14} className={cn(tagging.includes(item.id) && 'animate-pulse')} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Edit ${item.name}`}
                    onClick={() => setEditing(item.id)}
                  >
                    <Pencil size={14} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${item.name} from library`}
                    onClick={() => void remove(item)}
                  >
                    <Trash2 size={14} />
                  </Button>
                </li>
              ),
            )}
          </ul>
        )}
      </div>
      <p className="mt-2 text-[11px] leading-snug text-muted">
        Clips stay on your computer and Cutroom never downloads any. Clips you don&apos;t own the rights to
        can get a reel muted or blocked by TikTok, Instagram or YouTube.
      </p>
    </div>
  )
}

export function filterItems(items: readonly LibraryItem[], text: string, tag: string | null): LibraryItem[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  return items.filter((it) => {
    if (tag && !it.tags.includes(tag)) return false
    const hay = [it.name, it.description, it.spokenText ?? '', ...it.tags].join(' ').toLowerCase()
    return words.every((w) => hay.includes(w))
  })
}

function LibraryItemEditor({
  item,
  onSave,
  onCancel,
}: {
  item: LibraryItem
  onSave: (id: string, patch: Partial<Pick<LibraryItem, 'name' | 'tags' | 'description' | 'role'>>) => void
  onCancel: () => void
}) {
  const [name, setName] = useState(item.name)
  const [tags, setTags] = useState(item.tags.join(', '))
  const [description, setDescription] = useState(item.description)
  const [role, setRole] = useState<MediaRole>(item.role)
  const field =
    'w-full rounded border border-line bg-panel-2 px-2 py-1 text-sm outline-none focus:border-accent'
  return (
    <li className="space-y-1 rounded border border-line p-2" aria-label={`Editing ${item.name}`}>
      <div className="flex items-center gap-2">
        <Thumb path={item.thumbnailPath} kind={item.kind} />
        <input aria-label="Name" className={field} value={name} onChange={(e) => setName(e.target.value)} />
        <Button variant="ghost" size="icon" aria-label="Cancel" onClick={onCancel}>
          <X size={14} />
        </Button>
      </div>
      <input
        aria-label="Tags"
        placeholder="Tags, separated by commas (shock, awkward)"
        className={field}
        value={tags}
        onChange={(e) => setTags(e.target.value)}
      />
      <textarea
        aria-label="Description"
        placeholder="What happens in it and when it fits (guy stares blankly, awkward silence)"
        className={cn(field, 'h-14 resize-none')}
        value={description}
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="flex items-center gap-2">
        <select
          aria-label="Use as"
          className={cn(field, 'w-auto')}
          value={role}
          onChange={(e) => setRole(e.target.value as MediaRole)}
        >
          {LIBRARY_ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_NAMES[r]}
            </option>
          ))}
        </select>
        <Button
          size="sm"
          className="ml-auto"
          onClick={() => onSave(item.id, { name, tags: parseTags(tags), description, role })}
        >
          Save
        </Button>
      </div>
    </li>
  )
}

/** A clip the AI can't pick well yet: no tags or no description. */
export const needsTags = (item: LibraryItem): boolean => item.tags.length === 0 || !item.description.trim()
