import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '../lib/utils'

/**
 * Two panes stacked vertically with a draggable divider. Each pane scrolls on its own, so content in one
 * can never draw over the other, whatever the window size. The split is remembered per `storageKey`.
 */
export function SplitPane({
  top,
  bottom,
  storageKey,
  initial = 0.55,
  minPx = 120,
  className,
  testId,
}: {
  top: ReactNode
  bottom: ReactNode
  storageKey: string
  /** Share of the height for the top pane, 0..1. */
  initial?: number
  /** Smallest height either pane can be dragged to. */
  minPx?: number
  className?: string
  testId?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [ratio, setRatio] = useState(() => {
    const saved = Number(globalThis.localStorage?.getItem(`split:${storageKey}`))
    return saved > 0 && saved < 1 ? saved : initial
  })
  const [dragging, setDragging] = useState(false)

  useEffect(() => {
    globalThis.localStorage?.setItem(`split:${storageKey}`, String(ratio))
  }, [ratio, storageKey])

  const moveTo = useCallback(
    (clientY: number) => {
      const rect = box.current?.getBoundingClientRect()
      if (!rect || rect.height <= 0) return
      const min = Math.min(minPx / rect.height, 0.45)
      setRatio(Math.min(1 - min, Math.max(min, (clientY - rect.top) / rect.height)))
    },
    [minPx],
  )

  return (
    <div
      ref={box}
      data-testid={testId}
      className={cn('grid min-h-0 min-w-0 overflow-hidden', className)}
      style={{ gridTemplateRows: `minmax(0, ${ratio}fr) 6px minmax(0, ${1 - ratio}fr)` }}
    >
      <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain" data-pane="top">
        {top}
      </div>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize panels"
        tabIndex={0}
        className={cn(
          'group flex cursor-row-resize items-center justify-center border-y border-line bg-panel outline-none',
          dragging ? 'bg-accent/30' : 'hover:bg-panel-2 focus-visible:bg-panel-2',
        )}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId)
          setDragging(true)
        }}
        onPointerMove={(e) => dragging && moveTo(e.clientY)}
        onPointerUp={() => setDragging(false)}
        onPointerCancel={() => setDragging(false)}
        onDoubleClick={() => setRatio(initial)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') setRatio((r) => Math.max(0.15, r - 0.05))
          if (e.key === 'ArrowDown') setRatio((r) => Math.min(0.85, r + 0.05))
        }}
      >
        <span className="h-0.5 w-8 rounded-full bg-line group-hover:bg-muted" />
      </div>
      <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain" data-pane="bottom">
        {bottom}
      </div>
    </div>
  )
}
