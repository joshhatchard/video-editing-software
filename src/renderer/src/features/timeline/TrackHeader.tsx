import type { ReactNode } from 'react'
import { Eye, EyeOff, Lock, LockOpen, Volume2, VolumeX } from 'lucide-react'
import { produce } from 'immer'
import type { Track } from '@shared/schema'
import { cn } from '../../lib/utils'
import { useEditor } from '../../store/editor'
import { HEADER_W, rowHeight } from './layout'

type Flag = 'muted' | 'hidden' | 'locked'

/**
 * Track flags aren't in the edit-list vocabulary, so they go through `replace` (still one undo step each).
 */
export function toggleTrackFlag(trackId: string, flag: Flag): void {
  const { project, replace } = useEditor.getState()
  const track = project.tracks.find((t) => t.id === trackId)
  if (!track) return
  const next = produce(project, (d) => {
    const t = d.tracks.find((x) => x.id === trackId)!
    t[flag] = !t[flag]
  })
  const verb = { muted: ['Mute', 'Unmute'], hidden: ['Hide', 'Show'], locked: ['Lock', 'Unlock'] }[flag]
  replace(next, `${track[flag] ? verb[1] : verb[0]} ${track.name}`)
}

export function TrackHeader({ track }: { track: Track }) {
  const canMute = track.kind !== 'text'
  const canHide = track.kind !== 'audio'
  return (
    <div
      data-testid="track-header"
      className="sticky left-0 z-30 flex shrink-0 items-center gap-1 border-r border-b border-line bg-panel px-2"
      style={{ width: HEADER_W, height: rowHeight(track) }}
    >
      <span
        className={cn('min-w-0 flex-1 truncate text-xs', track.main ? 'font-semibold text-fg' : 'text-muted')}
      >
        {track.name}
      </span>
      {canMute && (
        <FlagButton
          on={track.muted}
          label={track.muted ? 'Unmute track' : 'Mute track'}
          onClick={() => toggleTrackFlag(track.id, 'muted')}
        >
          {track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
        </FlagButton>
      )}
      {canHide && (
        <FlagButton
          on={track.hidden}
          label={track.hidden ? 'Show track' : 'Hide track'}
          onClick={() => toggleTrackFlag(track.id, 'hidden')}
        >
          {track.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
        </FlagButton>
      )}
      <FlagButton
        on={track.locked}
        label={track.locked ? 'Unlock track' : 'Lock track'}
        onClick={() => toggleTrackFlag(track.id, 'locked')}
      >
        {track.locked ? <Lock size={12} /> : <LockOpen size={12} />}
      </FlagButton>
    </div>
  )
}

function FlagButton(props: { on: boolean; label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.on}
      onClick={props.onClick}
      onPointerDown={(e) => e.stopPropagation()}
      className={cn(
        'grid h-5 w-5 shrink-0 place-items-center rounded hover:bg-panel-2',
        props.on ? 'text-accent-2' : 'text-muted',
      )}
    >
      {props.children}
    </button>
  )
}
