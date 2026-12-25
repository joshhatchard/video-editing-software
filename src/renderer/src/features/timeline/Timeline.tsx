import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Plus, X } from 'lucide-react'
import { clipEnd, findClip, projectDuration, snapToFrame } from '@shared/engine'
import type { Clip, Project, Track } from '@shared/schema'
import { cn } from '../../lib/utils'
import { useEditor } from '../../store/editor'
import { runTimelineAction } from './actions'
import { ClipView, type ClipPart } from './ClipView'
import { acceptsDrag, dropTargetFor, handleTimelineDrop } from './drop'
import { edgeScrollSpeed, zoomAround } from './geometry'
import { useShuttle } from './hooks'
import { isTypingTarget, keyToAction } from './keymap'
import {
  DRAG_THRESHOLD,
  HEADER_W,
  RULER_H,
  TAIL_SECONDS,
  rowHeight,
  trackAtContentY,
  tracksInBand,
} from './layout'
import {
  clipsInBox,
  cutsOnTrack,
  laneOf,
  planMove,
  planRippleTrim,
  planTrim,
  type Edge,
  type MovePlan,
  type TrimPlan,
} from './ops'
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
      scroll0: number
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
      scroll0: number
      moved: boolean
      ripple: boolean
      points: SnapPoint[]
      plan?: TrimPlan
      guide?: number
    }
  | { kind: 'scrub'; points: SnapPoint[] }
  | {
      kind: 'box'
      /** Box corners in timeline seconds and content-space y (0 = top of the ruler). */
      t0: number
      y0: number
      t1: number
      y1: number
      base: string[]
      moved: boolean
    }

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
  const content = useRef<HTMLDivElement>(null)
  const dragRef = useRef<Drag | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const [view, setView] = useState({ left: 0, width: 1200 })
  /** Where a drag from the media bin or the desktop would land. */
  const [dropHint, setDropHint] = useState<{ time: number; trackId?: string } | null>(null)
  const [dropError, setDropError] = useState<string | null>(null)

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

  /** Content-space y (0 = top of the ruler) under a pointer. */
  const contentY = (clientY: number): number => clientY - (content.current?.getBoundingClientRect().top ?? 0)
  const trackAtY = (clientY: number) =>
    trackAtContentY(useEditor.getState().project.tracks, contentY(clientY))
  const scrollLeft = () => scroller.current?.scrollLeft ?? 0

  // ------------------------------------------------------------------ pointer gestures

  /**
   * Follow a pointer gesture on the window. While the pointer sits near the left or right edge of the
   * lanes, the timeline scrolls and the gesture is re-run so the dragged thing keeps up.
   */
  const listen = (onMove: (e: PointerEvent) => void, onUp: (e: PointerEvent) => void) => {
    let last: PointerEvent | null = null
    let raf = 0
    const speed = () => {
      const el = scroller.current
      if (!el || !last) return 0
      const r = el.getBoundingClientRect()
      return edgeScrollSpeed(last.clientX, r.left + HEADER_W, r.right)
    }
    const tick = () => {
      raf = 0
      const el = scroller.current
      const v = speed()
      if (!el || !last || v === 0) return
      const before = el.scrollLeft
      el.scrollLeft = Math.max(0, before + v)
      if (el.scrollLeft !== before) onMove(last)
      raf = requestAnimationFrame(tick)
    }
    const move = (e: PointerEvent) => {
      last = e
      onMove(e)
      if (!raf && speed() !== 0) raf = requestAnimationFrame(tick)
    }
    const up = (e: PointerEvent) => {
      if (raf) cancelAnimationFrame(raf)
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
        scroll0: scrollLeft(),
        moved: false,
        collapseOnClick: !additive && sel.length > 1,
        points: snapPoints(s.project, s.time, sel),
      })
      listen(
        (ev) => {
          const d = dragRef.current
          if (d?.kind !== 'move') return
          const dx = ev.clientX - d.x0 + scrollLeft() - d.scroll0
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
      scroll0: scrollLeft(),
      moved: false,
      ripple: e.shiftKey,
      points: snapPoints(s.project, s.time, [clip.id]),
    })
    listen(
      (ev) => {
        const d = dragRef.current
        if (d?.kind !== 'trim') return
        const dx = ev.clientX - d.x0 + scrollLeft() - d.scroll0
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
        // Shift (held at the start or now) ripples: later clips follow the edge.
        const ripple = d.ripple || ev.shiftKey
        const plan = ripple
          ? planRippleTrim(p, d.clipId, d.edge, snapped.time)
          : planTrim(p, d.clipId, d.edge, snapped.time)
        const landed = d.edge === 'start' ? plan.start : plan.start + plan.duration
        const guide =
          !ripple && snapped.snappedTo && Math.abs(landed - snapped.time) < 1e-6
            ? snapped.snappedTo.time
            : undefined
        updateDrag({ ...d, moved: true, ripple, plan, guide })
      },
      () => {
        const d = dragRef.current
        updateDrag(null)
        if (d?.kind === 'trim' && d.moved && d.plan?.ok && d.plan.ops.length)
          useEditor.getState().apply(d.plan.ops, d.ripple ? 'Ripple trim' : 'Trim clip')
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

  /**
   * Press on empty lane space: a click clears the selection and moves the playhead there; a drag draws a
   * box that selects every clip it touches (Shift/Cmd adds to the selection).
   */
  const onLanePointerDown = (e: ReactPointerEvent) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return
    e.preventDefault()
    const s = useEditor.getState()
    const additive = e.shiftKey || e.metaKey || e.ctrlKey
    const t0 = timeAtX(e.clientX)
    const y0 = contentY(e.clientY)
    const startX = e.clientX
    const startY = e.clientY
    updateDrag({ kind: 'box', t0, y0, t1: t0, y1: y0, base: additive ? s.selectedClipIds : [], moved: false })
    listen(
      (ev) => {
        const d = dragRef.current
        if (d?.kind !== 'box') return
        if (!d.moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < DRAG_THRESHOLD) return
        const t1 = timeAtX(ev.clientX)
        const y1 = contentY(ev.clientY)
        const st = useEditor.getState()
        const hits = clipsInBox(st.project, tracksInBand(st.project.tracks, d.y0, y1), d.t0, t1)
        st.select([...new Set([...d.base, ...hits])])
        updateDrag({ ...d, t1, y1, moved: true })
      },
      (ev) => {
        const d = dragRef.current
        updateDrag(null)
        if (d?.kind !== 'box' || d.moved) return
        const st = useEditor.getState()
        if (!additive) st.select([])
        st.setPlaying(false)
        useTimelineUi.getState().setShuttleRate(0)
        seekTo(
          ev.clientX,
          snapPoints(st.project, 0).filter((p) => p.kind !== 'playhead'),
          !ev.altKey,
        )
      },
    )
  }

  // ------------------------------------------------------------------ drops from the bin and desktop

  const dropPoint = (e: ReactDragEvent) => {
    const s = useEditor.getState()
    const time = snapTime(timeAtX(e.clientX), snapPoints(s.project, s.time), {
      zoom: s.zoom,
      fps: s.project.settings.fps,
      enabled: useTimelineUi.getState().snapping && !e.altKey,
    }).time
    return { time, trackId: trackAtY(e.clientY) }
  }

  const onDragOver = (e: ReactDragEvent) => {
    if (!acceptsDrag(e.dataTransfer.types)) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    const next = dropPoint(e)
    setDropHint((h) => (h && h.time === next.time && h.trackId === next.trackId ? h : next))
  }

  const onDragLeave = (e: ReactDragEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropHint(null)
  }

  const onDrop = async (e: ReactDragEvent) => {
    if (!acceptsDrag(e.dataTransfer.types)) return
    e.preventDefault()
    const { time, trackId } = dropPoint(e)
    setDropHint(null)
    const track = useEditor.getState().project.tracks.find((t) => t.id === trackId)
    // The drop data must be read before the first await; handleTimelineDrop does that synchronously.
    const err = await handleTimelineDrop(e.dataTransfer, time, dropTargetFor(track))
    setDropError(err)
  }

  useEffect(() => {
    if (!dropError) return
    const id = setTimeout(() => setDropError(null), 6000)
    return () => clearTimeout(id)
  }, [dropError])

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
      const shifted = (drag.plan.shifts ?? [])
        .filter((sh) => sh.trackId === trackId)
        .map((sh) => ({ clipId: sh.clipId, start: sh.start, invalid: false }))
      return [
        {
          clipId: c.id,
          start: drag.plan.start,
          duration: drag.plan.duration,
          sourceIn: drag.plan.sourceIn ?? sourceIn,
          invalid: false,
        },
        ...shifted,
      ]
    }
    return []
  }
  const hiddenIds = new Set<string>(
    drag?.kind === 'move' && drag.moved && drag.plan
      ? drag.plan.placements.map((p) => p.clipId)
      : drag?.kind === 'trim' && drag.moved && drag.plan?.ok
        ? [drag.clipId, ...(drag.plan.shifts ?? []).map((sh) => sh.clipId)]
        : [],
  )
  const contentHeight = RULER_H + project.tracks.reduce((h, t) => h + rowHeight(t), 0)
  const guide = drag && (drag.kind === 'move' || drag.kind === 'trim') ? drag.guide : undefined
  const box = drag?.kind === 'box' && drag.moved ? drag : undefined
  const assetOf = (c: Clip) =>
    c.type === 'media' ? project.media.find((m) => m.id === c.mediaId) : undefined

  return (
    <div className="relative flex h-full flex-col bg-panel" data-testid="timeline">
      <Toolbar viewportWidth={viewportWidth} />
      {dropError && (
        <div
          role="status"
          className="absolute bottom-3 left-3 z-50 max-w-sm rounded-md border border-red-500/60 bg-panel-2 px-3 py-2 text-xs text-fg shadow-xl"
        >
          {dropError}
        </div>
      )}
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-auto"
        data-testid="timeline-scroller"
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={(e) => void onDrop(e)}
      >
        <div
          ref={content}
          className="relative"
          style={{ width: HEADER_W + laneWidth, minHeight: contentHeight }}
        >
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
              data-testid="timeline-track"
              data-track-id={track.id}
              className={cn(
                'group/row flex',
                track.hidden && 'opacity-50',
                dropHint?.trackId === track.id && 'bg-accent/10',
              )}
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
          {box && (
            <div
              data-testid="selection-box"
              className="pointer-events-none absolute z-40 border border-accent bg-accent/15"
              style={{
                left: HEADER_W + Math.min(box.t0, box.t1) * zoom,
                width: Math.abs(box.t1 - box.t0) * zoom,
                top: Math.min(box.y0, box.y1),
                height: Math.abs(box.y1 - box.y0),
              }}
            />
          )}
          {dropHint && (
            <div
              data-testid="drop-indicator"
              className="pointer-events-none absolute top-0 bottom-0 z-40 w-0.5 bg-accent"
              style={{ left: HEADER_W + dropHint.time * zoom }}
            />
          )}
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
