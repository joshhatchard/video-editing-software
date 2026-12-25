import { useState, type ReactNode } from 'react'
import { Eye, EyeOff, Lock, LockOpen, Volume2, VolumeX } from 'lucide-react'
import type { Track } from '@shared/schema'
import { cn } from '../../lib/utils'
import { useEditor } from '../../store/editor'
import { HEADER_W, rowHeight } from './layout'

type Flag = 'muted' | 'hidden' | 'locked'

/** Mute, hide or lock a track: one `setTrackProps` op, so it shares the edit list's undo. */
export function toggleTrackFlag(trackId: string, flag: Flag): void {
  const { project, apply } = useEditor.getState()
  const track = project.tracks.find((t) => t.id === trackId)
  if (!track) return
  const verb = { muted: ['Mute', 'Unmute'], hidden: ['Hide', 'Show'], locked: ['Lock', 'Unlock'] }[flag]
  apply(
    [{ op: 'setTrackProps', trackId, [flag]: !track[flag] }],
    `${track[flag] ? verb[1] : verb[0]} ${track.name}`,
  )
}

/** Rename a track. Blank or unchanged names do nothing. */
export function renameTrack(trackId: string, name: string): void {
  const { project, apply } = useEditor.getState()
  const track = project.tracks.find((t) => t.id === trackId)
  const next = name.trim()
  if (!track || !next || next === track.name) return
  apply([{ op: 'setTrackProps', trackId, name: next }], `Rename ${track.name}`)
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
      <TrackName track={track} />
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

/** Track name; double-click to rename (Enter saves, Esc cancels). */
function TrackName({ track }: { track: Track }) {
  const [editing, setEditing] = useState(false)
  if (editing)
    return (
      <input
        aria-label="Track name"
        defaultValue={track.name}
        autoFocus
        onFocus={(e) => e.currentTarget.select()}
        onPointerDown={(e) => e.stopPropagation()}
        onBlur={(e) => {
          renameTrack(track.id, e.currentTarget.value)
          setEditing(false)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
          if (e.key === 'Escape') {
            e.currentTarget.value = track.name
            e.currentTarget.blur()
          }
        }}
        className="min-w-0 flex-1 rounded border border-accent bg-bg px-1 text-xs text-fg outline-none"
      />
    )
  return (
    <span
      title="Double-click to rename"
      onDoubleClick={() => setEditing(true)}
      className={cn('min-w-0 flex-1 truncate text-xs', track.main ? 'font-semibold text-fg' : 'text-muted')}
    >
      {track.name}
    </span>
  )
}
