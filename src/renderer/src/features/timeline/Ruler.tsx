import { useMemo, type PointerEvent as ReactPointerEvent } from 'react'
import { ticks } from './geometry'
import { HEADER_W, RULER_H } from './layout'

export interface RulerProps {
  zoom: number
  fps: number
  width: number
  /** Visible range in seconds, so only on-screen ticks are drawn. */
  from: number
  to: number
  onScrubStart: (e: ReactPointerEvent) => void
}

export function Ruler({ zoom, fps, width, from, to, onScrubStart }: RulerProps) {
  const list = useMemo(() => ticks(from, to, zoom, fps), [from, to, zoom, fps])
  return (
    <div className="sticky top-0 z-40 flex" style={{ height: RULER_H, width: HEADER_W + width }}>
      <div
        className="sticky left-0 z-50 shrink-0 border-r border-b border-line bg-panel"
        style={{ width: HEADER_W }}
      />
      <div
        data-testid="timeline-ruler"
        className="relative flex-1 cursor-text border-b border-line bg-panel-2/80 backdrop-blur"
        onPointerDown={onScrubStart}
      >
        {list.map((t) => (
          <div
            key={t.time.toFixed(5)}
            className="pointer-events-none absolute bottom-0"
            style={{ left: t.time * zoom }}
          >
            <div className={t.major ? 'h-2.5 w-px bg-muted' : 'h-1.5 w-px bg-line'} />
            {t.label && (
              <span className="absolute bottom-2.5 left-1 text-[9px] whitespace-nowrap text-muted tabular-nums">
                {t.label}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
