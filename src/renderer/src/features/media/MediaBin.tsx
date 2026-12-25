import { useState } from 'react'
import { cn } from '../../lib/utils'
import { AudioPanel } from './AudioPanel'
import { LibraryPanel } from './LibraryPanel'
import { ProjectMediaPanel } from './ProjectMediaPanel'

const TABS = [
  { id: 'media', label: 'Media' },
  { id: 'library', label: 'Memes' },
  { id: 'audio', label: 'Audio' },
] as const
type TabId = (typeof TABS)[number]['id']

/** WS8 owns this folder (media bin + meme library + music/voiceover). */
export function MediaBin() {
  const [tab, setTab] = useState<TabId>('media')
  return (
    <div className="flex h-full min-h-0 flex-col p-3" data-testid="media-bin">
      <div role="tablist" aria-label="Media" className="mb-3 flex gap-1 rounded-md bg-panel-2 p-0.5">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn(
              'flex-1 rounded px-2 py-1 text-xs font-semibold',
              tab === t.id ? 'bg-panel text-fg shadow' : 'text-muted hover:text-fg',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'media' && <ProjectMediaPanel />}
      {tab === 'library' && <LibraryPanel />}
      {tab === 'audio' && <AudioPanel />}
    </div>
  )
}
