import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Plus, X } from 'lucide-react'
import { clipEnd, findClip, projectDuration, snapToFrame } from '@shared/engine'
import type { Clip, Project, Track } from '@shared/schema'
import { cn } from '../../lib/utils'
import { useEditor } from '../../store/editor'
import { runTimelineAction } from './actions'
import { ClipView, type ClipPart } from './ClipView'
import { zoomAround } from './geometry'
import { useShuttle } from './hooks'
import { isTypingTarget, keyToAction } from './keymap'
import { DRAG_THRESHOLD, HEADER_W, RULER_H, TAIL_SECONDS, rowHeight } from './layout'
import { cutsOnTrack, laneOf, planMove, planTrim, type Edge, type MovePlan, type TrimPlan } from './ops'
import { Ruler } from './Ruler'
import { snapPoints, snapSpan, snapTime, type SnapPoint } from './snapping'
import { Toolbar } from './Toolbar'
import { TrackHeader } from './TrackHeader'
import { useTimelineUi } from './uiState'

type Drag =
  | {
      kind: 'move'
      clipId: string
      selection: string[]
      x0: number
      y0: number
      moved: boolean
      collapseOnClick: boolean
      points: SnapPoint[]
      plan?: MovePlan
      guide?: number
    }
  | {
      kind: 'trim'
      clipId: string
      edge: Edge
      x0: number
      moved: boolean
      points: SnapPoint[]
      plan?: TrimPlan
      guide?: number
    }
  | { kind: 'scrub'; points: SnapPoint[] }

interface Ghost {
  clipId: string
  start: number
  duration?: number
  sourceIn?: number
  invalid: boolean
}

/**
 * The timeline: tracks with clips (thumbnails + waveforms), ruler, playhead, drag/trim/split/delete,
 * snapping, zoom and keyboard shortcuts. Every project change goes through `useEditor().apply`.
 */
export function Timeline() {
  const project = useEditor((s) => s.project)
  const zoom = useEditor((s) => s.zoom)
  const time = useEditor((s) => s.time)
  const playing = useEditor((s) => s.playing)
  const selected = useEditor((s) => s.selectedClipIds)
  const shuttleRate = useTimelineUi((s) => s.shuttleRate)
  useShuttle()

  const scroller = useRef<HTMLDivElement>(null)
  const rows = useRef(new Map<string, HTMLDivElement>())
  const dragRef = useRef<Drag | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [view, setView] = useState({ left: 0, width: 1200 })

  const duration = projectDuration(project)
  const laneSeconds = Math.max(duration + TAIL_SECONDS, (view.width - HEADER_W) / zoom)
  const laneWidth = laneSeconds * zoom
  const viewportWidth = useCallback(
    () => Math.max(200, (scroller.current?.clientWidth || 1200) - HEADER_W),
    [],
  )

  const updateDrag = (d: Drag | null) => {
    dragRef.current = d
    setDrag(d ? { ...d } : null)
  }

  /** Timeline seconds under a pointer x (client coordinates). */
  const timeAtX = (clientX: number): number => {
    const el = scroller.current
    const left = el?.getBoundingClientRect().left ?? 0
    const x = clientX - left + (el?.scrollLeft ?? 0) - HEADER_W
    return Math.max(0, x / useEditor.getState().zoom)
  }

  const trackAtY = (clientY: number): string | undefined => {
    for (const [id, el] of rows.current) {
      const r = el.getBoundingClientRect()
      if (r.height > 0 && clientY >= r.top && clientY < r.bottom) return id
    }
    return undefined
  }

  // ------------------------------------------------------------------ pointer gestures

  const listen = (onMove: (e: PointerEvent) => void, onUp: (e: PointerEvent) => void) => {
    const move = (e: PointerEvent) => onMove(e)
    const up = (e: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      onUp(e)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const onClipPointerDown = (e: ReactPointerEvent, clip: Clip, track: Track, part: ClipPart) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const s = useEditor.getState()
    if (track.locked) {
      s.select([clip.id])
      return
    }
    e.preventDefault()
    const additive = e.shiftKey || e.metaKey || e.ctrlKey
    let sel = s.selectedClipIds.filter((id) => findClip(s.project, id))
    if (additive && part === 'body') {
      sel = sel.includes(clip.id) ? sel.filter((id) => id !== clip.id) : [...sel, clip.id]
      s.select(sel)
      if (!sel.includes(clip.id)) return
    } else if (!sel.includes(clip.id) || part !== 'body') {
      sel = [clip.id]
      s.select(sel)
    }
    const fps = s.project.settings.fps
    const snapOn = () => useTimelineUi.getState().snapping

    if (part === 'body') {
      updateDrag({
        kind: 'move',
        clipId: clip.id,
        selection: sel,
        x0: e.clientX,
        y0: e.clientY,
        moved: false,
        collapseOnClick: !additive && sel.length > 1,
        points: snapPoints(s.project, s.time, sel),
      })
      listen(
        (ev) => {
          const d = dragRef.current
          if (d?.kind !== 'move') return
          const dx = ev.clientX - d.x0
          const dy = ev.clientY - d.y0
          if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return
          const { project: p, zoom: z } = useEditor.getState()
          const c = findClip(p, d.clipId)
          if (!c) return
          const snapped = snapSpan(c.clip.start + dx / z, c.clip.duration, d.points, {
            zoom: z,
            fps,
            enabled: snapOn() && !ev.altKey,
          })
          const target = d.selection.length === 1 ? (trackAtY(ev.clientY) ?? c.track.id) : undefined
          const plan = planMove(p, d.clipId, d.selection, snapped.time, target)
          const landed = plan.placements.find((x) => x.clipId === d.clipId)?.start
          const guide =
            snapped.snappedTo && landed !== undefined && Math.abs(landed - snapped.time) < 1e-6
              ? snapped.snappedTo.time
              : undefined
          updateDrag({ ...d, moved: true, plan, guide })
        },
        () => {
          const d = dragRef.current
          updateDrag(null)
          if (d?.kind !== 'move') return
          if (!d.moved) {
            if (d.collapseOnClick) useEditor.getState().select([d.clipId])
            return
          }
          if (d.plan?.ok && d.plan.ops.length)
            useEditor.getState().apply(d.plan.ops, d.selection.length > 1 ? 'Move clips' : 'Move clip')
        },
      )
      return
    }

    const edge: Edge = part
    updateDrag({
      kind: 'trim',
      clipId: clip.id,
      edge,
      x0: e.clientX,
      moved: false,
      points: snapPoints(s.project, s.time, [clip.id]),
    })
    listen(
      (ev) => {
        const d = dragRef.current
        if (d?.kind !== 'trim') return
        const dx = ev.clientX - d.x0
        if (!d.moved && Math.abs(dx) < DRAG_THRESHOLD) return
        const { project: p, zoom: z } = useEditor.getState()
        const c = findClip(p, d.clipId)
        if (!c) return
        const origEdge = d.edge === 'start' ? c.clip.start : clipEnd(c.clip)
        const snapped = snapTime(origEdge + dx / z, d.points, {
          zoom: z,
          fps,
          enabled: snapOn() && !ev.altKey,
        })
        const plan = planTrim(p, d.clipId, d.edge, snapped.time)
        const landed = d.edge === 'start' ? plan.start : plan.start + plan.duration
        const guide =
          snapped.snappedTo && Math.abs(landed - snapped.time) < 1e-6 ? snapped.snappedTo.time : undefined
        updateDrag({ ...d, moved: true, plan, guide })
      },
      () => {
        const d = dragRef.current
        updateDrag(null)
        if (d?.kind === 'trim' && d.moved && d.plan?.ok && d.plan.ops.length)
          useEditor.getState().apply(d.plan.ops, 'Trim clip')
      },
    )
  }

  const seekTo = (clientX: number, points: SnapPoint[], snap: boolean) => {
    const s = useEditor.getState()
    const fps = s.project.settings.fps
    const r = snapTime(timeAtX(clientX), points, {
      zoom: s.zoom,
      fps,
      enabled: snap && useTimelineUi.getState().snapping,
    })
    s.setTime(snapToFrame(r.time, fps))
  }

  const onScrubStart = (e: ReactPointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const s = useEditor.getState()
    s.setPlaying(false)
    useTimelineUi.getState().setShuttleRate(0)
    const points = snapPoints(s.project, 0).filter((p) => p.kind !== 'playhead')
    updateDrag({ kind: 'scrub', points })
    seekTo(e.clientX, points, !e.altKey)
    listen(
      (ev) => seekTo(ev.clientX, points, !ev.altKey),
      () => updateDrag(null),
    )
  }

  const onLanePointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return
    if (!(e.shiftKey || e.metaKey || e.ctrlKey)) useEditor.getState().select([])
    onScrubStart(e)
  }

  // ------------------------------------------------------------------ keyboard, wheel, scroll

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTypingTarget(e.target)) return
      if (e.key === 'Escape' && dragRef.current) {
        dragRef.current = null
        setDrag(null)
        e.preventDefault()
        return
      }
      const action = keyToAction(e)
      if (action && runTimelineAction(action, { viewportWidth: viewportWidth() })) e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [viewportWidth])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      const s = useEditor.getState()
      const anchorX = e.clientX - el.getBoundingClientRect().left - HEADER_W
      const next = zoomAround(s.zoom, el.scrollLeft, Math.max(0, anchorX), Math.exp(-e.deltaY * 0.0025))
      s.setZoom(next.zoom)
      requestAnimationFrame(() => (el.scrollLeft = next.scrollLeft))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const sync = () => setView({ left: el.scrollLeft, width: el.clientWidth || 1200 })
    sync()
    el.addEventListener('scroll', sync, { passive: true })
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(sync) : null
    ro?.observe(el)
    return () => {
      el.removeEventListener('scroll', sync)
      ro?.disconnect()
    }
  }, [])

  // Keep the playhead on screen while playing.
  useEffect(() => {
    const el = scroller.current
    if (!el || !(playing || shuttleRate !== 0) || dragRef.current) return
    const x = time * zoom
    const visible = el.clientWidth - HEADER_W
    if (visible <= 0) return
    if (x < el.scrollLeft || x > el.scrollLeft + visible - 24) el.scrollLeft = Math.max(0, x - visible * 0.2)
  }, [time, zoom, playing, shuttleRate])

  // ------------------------------------------------------------------ render

  const ghostsFor = (trackId: string): Ghost[] => {
    if (drag?.kind === 'move' && drag.moved && drag.plan) {
      const ok = drag.plan.ok
      return drag.plan.placements
        .filter((pl) => pl.trackId === trackId)
        .map((pl) => ({ clipId: pl.clipId, start: pl.start, invalid: !ok }))
    }
    if (drag?.kind === 'trim' && drag.moved && drag.plan?.ok) {
      const hit = findClip(project, drag.clipId)
      if (!hit || hit.track.id !== trackId) return []
      const c = hit.clip
      const sourceIn =
        c.type === 'media' && drag.edge === 'start'
          ? Math.max(0, c.sourceIn + (drag.plan.start - c.start) * c.speed)
          : undefined
      return [
        { clipId: c.id, start: drag.plan.start, duration: drag.plan.duration, sourceIn, invalid: false },
      ]
    }
    return []
  }
  const hiddenIds = new Set<string>(
    drag?.kind === 'move' && drag.moved && drag.plan
      ? drag.plan.placements.map((p) => p.clipId)
      : drag?.kind === 'trim' && drag.moved && drag.plan?.ok
        ? [drag.clipId]
        : [],
  )
  const contentHeight = RULER_H + project.tracks.reduce((h, t) => h + rowHeight(t), 0)
  const guide = drag && drag.kind !== 'scrub' ? drag.guide : undefined
  const assetOf = (c: Clip) =>
    c.type === 'media' ? project.media.find((m) => m.id === c.mediaId) : undefined

  return (
    <div className="flex h-full flex-col bg-panel" data-testid="timeline">
      <Toolbar viewportWidth={viewportWidth} />
      <div ref={scroller} className="relative min-h-0 flex-1 overflow-auto" data-testid="timeline-scroller">
        <div className="relative" style={{ width: HEADER_W + laneWidth, minHeight: contentHeight }}>
          <Ruler
            zoom={zoom}
            fps={project.settings.fps}
            width={laneWidth}
            from={Math.max(0, view.left / zoom - 1)}
            to={(view.left + view.width) / zoom + 1}
            onScrubStart={onScrubStart}
          />
          {project.tracks.map((track) => (
            <div
              key={track.id}
              ref={(el) => {
                if (el) rows.current.set(track.id, el)
                else rows.current.delete(track.id)
              }}
              data-testid="timeline-track"
              data-track-id={track.id}
              className={cn('group/row flex', track.hidden && 'opacity-50')}
              style={{ height: rowHeight(track) }}
            >
              <TrackHeader track={track} />
              <div
                className={cn(
                  'relative flex-1 border-b border-line',
                  track.main ? 'bg-panel-2/60' : 'bg-bg/40',
                )}
                onPointerDown={onLanePointerDown}
              >
                {track.clips
                  .filter((c) => !hiddenIds.has(c.id))
                  .map((c) => (
                    <ClipView
                      key={c.id}
                      clip={c}
                      asset={assetOf(c)}
                      lane={laneOf(project, c)}
                      zoom={zoom}
                      selected={selected.includes(c.id)}
                      locked={track.locked}
                      muted={track.muted}
                      onPointerDown={(e, part) => onClipPointerDown(e, c, track, part)}
                    />
                  ))}
                {ghostsFor(track.id).map((g) => {
                  const c = findClip(project, g.clipId)?.clip
                  if (!c) return null
                  return (
                    <ClipView
                      key={`ghost-${c.id}`}
                      clip={c}
                      asset={assetOf(c)}
                      lane={laneOf(project, c)}
                      zoom={zoom}
                      start={g.start}
                      duration={g.duration}
                      sourceIn={g.sourceIn}
                      selected
                      ghost
                      invalid={g.invalid}
                      muted={track.muted}
                    />
                  )
                })}
                {!drag && track.kind === 'video' && !track.locked && (
                  <CutMarkers project={project} track={track} zoom={zoom} />
                )}
              </div>
            </div>
          ))}
          {guide !== undefined && guide * zoom >= view.left && (
            <div
              data-testid="snap-guide"
              className="pointer-events-none absolute top-0 bottom-0 z-30 w-px bg-accent-2"
              style={{ left: HEADER_W + guide * zoom }}
            />
          )}
          {/* Hidden while scrolled under the sticky track headers. */}
          {time * zoom >= view.left - 1 && (
            <Playhead x={HEADER_W + time * zoom} onScrubStart={onScrubStart} />
          )}
        </div>
      </div>
    </div>
  )
}

function Playhead({ x, onScrubStart }: { x: number; onScrubStart: (e: ReactPointerEvent) => void }) {
  return (
    <div
      data-testid="timeline-playhead"
      className="pointer-events-none absolute top-0 bottom-0 z-[45] w-px bg-white"
      style={{ left: x }}
    >
      <div
        className="pointer-events-auto absolute top-0 -left-[6px] h-3 w-[13px] cursor-ew-resize rounded-b-sm bg-white [clip-path:polygon(0_0,100%_0,100%_60%,50%_100%,0_60%)]"
        onPointerDown={onScrubStart}
      />
    </div>
  )
}

/** Transition pills at cuts that have one, and a hover "+" to add a quick fade where there is none. */
function CutMarkers({ project, track, zoom }: { project: Project; track: Track; zoom: number }) {
  const apply = useEditor((s) => s.apply)
  return (
    <>
      {cutsOnTrack(project, track).map((cut) => {
        const key = `${cut.fromClipId}-${cut.toClipId}`
        const tr = cut.transitionId ? project.transitions.find((t) => t.id === cut.transitionId) : undefined
        if (tr) {
          const w = Math.max(14, tr.duration * zoom)
          return (
            <div
              key={key}
              data-testid="transition-marker"
              title={`${tr.type} · ${tr.duration.toFixed(2)} s`}
              className="group/tr absolute top-1/2 z-20 flex h-4 -translate-y-1/2 items-center justify-center rounded-full border border-white/70 bg-black/70 text-[9px] text-white"
              style={{ left: cut.time * zoom - w / 2, width: w }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {w > 40 && <span className="truncate px-1">{tr.type}</span>}
              <button
                type="button"
                aria-label={`Remove ${tr.type} transition`}
                className="absolute -top-2 -right-2 hidden h-3.5 w-3.5 place-items-center rounded-full bg-red-500 group-hover/tr:grid"
                onClick={() => apply([{ op: 'removeTransition', transitionId: tr.id }], 'Remove transition')}
              >
                <X size={9} />
              </button>
            </div>
          )
        }
        const a = findClip(project, cut.fromClipId)!.clip
        const b = findClip(project, cut.toClipId)!.clip
        const duration = Math.max(0.05, Math.min(0.3, a.duration / 2, b.duration / 2))
        return (
          <button
            key={key}
            type="button"
            data-testid="add-transition"
            aria-label="Add fade transition"
            title="Add a fade here"
            className="absolute top-1/2 z-20 hidden h-4 w-4 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-white text-black group-hover/row:grid"
            style={{ left: cut.time * zoom }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() =>
              apply(
                [
                  {
                    op: 'addTransition',
                    fromClipId: cut.fromClipId,
                    toClipId: cut.toClipId,
                    type: 'fade',
                    duration,
                  },
                ],
                'Add transition',
              )
            }
          >
            <Plus size={10} />
          </button>
        )
      })}
    </>
  )
}
