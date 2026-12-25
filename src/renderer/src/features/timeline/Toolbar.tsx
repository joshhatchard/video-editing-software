import { useState, type ReactNode } from 'react'
import { Keyboard, Magnet, Maximize2, Scissors, Trash2, ZoomIn, ZoomOut } from 'lucide-react'
import { cn } from '../../lib/utils'
import { useEditor } from '../../store/editor'
import { runTimelineAction } from './actions'
import { MAX_ZOOM, MIN_ZOOM, formatTimecode } from './geometry'
import { SHORTCUTS, type TimelineAction } from './keymap'
import { useTimelineUi } from './uiState'

export function Toolbar({ viewportWidth }: { viewportWidth: () => number }) {
  const time = useEditor((s) => s.time)
  const fps = useEditor((s) => s.project.settings.fps)
  const zoom = useEditor((s) => s.zoom)
  const setZoom = useEditor((s) => s.setZoom)
  const hasSelection = useEditor((s) => s.selectedClipIds.length > 0)
  const snapping = useTimelineUi((s) => s.snapping)
  const rate = useTimelineUi((s) => s.shuttleRate)
  const [help, setHelp] = useState(false)
  const run = (a: TimelineAction) => runTimelineAction(a, { viewportWidth: viewportWidth() })

  return (
    <div className="relative flex h-9 shrink-0 items-center gap-1 border-b border-line bg-panel px-2">
      <ToolButton label="Split at playhead (S)" onClick={() => run('split')}>
        <Scissors size={14} />
      </ToolButton>
      <ToolButton label="Delete (Delete)" disabled={!hasSelection} onClick={() => run('delete')}>
        <Trash2 size={14} />
      </ToolButton>
      <ToolButton
        label="Ripple delete (Shift+Delete)"
        disabled={!hasSelection}
        onClick={() => run('rippleDelete')}
        className="w-auto px-1.5 text-[11px]"
      >
        <Trash2 size={14} />
        <span>Ripple</span>
      </ToolButton>
      <div className="mx-1 h-4 w-px bg-line" />
      <ToolButton
        label={snapping ? 'Snapping on (N)' : 'Snapping off (N)'}
        pressed={snapping}
        onClick={() => run('toggleSnap')}
      >
        <Magnet size={14} />
      </ToolButton>
      <span data-testid="timeline-timecode" className="ml-2 text-xs text-fg tabular-nums">
        {formatTimecode(time, fps)}
      </span>
      {rate !== 0 && rate !== 1 && (
        <span className="rounded bg-accent/30 px-1 text-[10px] text-fg tabular-nums">
          {rate > 0 ? '▶' : '◀'} {Math.abs(rate)}x
        </span>
      )}
      <div className="ml-auto flex items-center gap-1">
        <ToolButton label="Zoom out (−)" onClick={() => run('zoomOut')}>
          <ZoomOut size={14} />
        </ToolButton>
        <input
          type="range"
          aria-label="Timeline zoom"
          min={Math.log(MIN_ZOOM)}
          max={Math.log(MAX_ZOOM)}
          step={0.01}
          value={Math.log(zoom)}
          onChange={(e) => setZoom(Math.exp(Number(e.target.value)))}
          className="w-24 accent-accent"
        />
        <ToolButton label="Zoom in (+)" onClick={() => run('zoomIn')}>
          <ZoomIn size={14} />
        </ToolButton>
        <ToolButton label="Zoom to fit (Shift+Z)" onClick={() => run('zoomFit')}>
          <Maximize2 size={14} />
        </ToolButton>
        <ToolButton label="Keyboard shortcuts" pressed={help} onClick={() => setHelp((h) => !h)}>
          <Keyboard size={14} />
        </ToolButton>
      </div>
      {help && (
        <div
          role="dialog"
          aria-label="Timeline shortcuts"
          className="absolute right-2 bottom-10 z-50 w-80 rounded-lg border border-line bg-panel-2 p-3 text-xs shadow-2xl"
        >
          <table className="w-full">
            <tbody>
              {SHORTCUTS.map((s) => (
                <tr key={s.keys}>
                  <td className="py-0.5 pr-3 whitespace-nowrap text-fg">{s.keys}</td>
                  <td className="py-0.5 text-muted">{s.does}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function ToolButton(props: {
  label: string
  onClick: () => void
  disabled?: boolean
  pressed?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.onClick}
      className={cn(
        'inline-flex h-7 w-7 items-center justify-center gap-1 rounded-md text-fg hover:bg-panel-2 disabled:pointer-events-none disabled:opacity-40',
        props.pressed && 'bg-accent/25 text-white',
        props.className,
      )}
    >
      {props.children}
    </button>
  )
}
