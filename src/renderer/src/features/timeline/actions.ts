import { findClip, projectDuration, snapToFrame } from '@shared/engine'
import { useEditor } from '../../store/editor'
import { fitZoom } from './geometry'
import { nextShuttleRate, type TimelineAction } from './keymap'
import { planDelete, planMove, planSplit, nextEditPoint, prevEditPoint } from './ops'
import { useTimelineUi } from './uiState'

export const ZOOM_STEP = 1.25

/**
 * Run one timeline action against the editor store. Every project change goes through `apply`, so it
 * shares the AI's undo stack. Returns false when the action did nothing (so the key can fall through).
 */
export function runTimelineAction(action: TimelineAction, opts: { viewportWidth: number }): boolean {
  const s = useEditor.getState()
  const ui = useTimelineUi.getState()
  const { project, time } = s
  const fps = project.settings.fps
  const frame = 1 / fps
  const selection = s.selectedClipIds.filter((id) => findClip(project, id))
  const seek = (t: number) => {
    stopShuttle()
    s.setTime(Math.min(Math.max(0, snapToFrame(t, fps)), Math.max(projectDuration(project), 0)))
  }

  switch (action) {
    case 'split': {
      const ops = planSplit(project, selection, snapToFrame(time, fps))
      if (!ops.length) return false
      s.apply(ops, ops.length > 1 ? 'Split clips' : 'Split clip')
      return true
    }
    case 'delete':
    case 'rippleDelete': {
      const ripple = action === 'rippleDelete'
      const ops = planDelete(project, selection, ripple)
      if (!ops.length) return false
      s.apply(ops, ripple ? 'Ripple delete' : 'Delete')
      s.select([])
      return true
    }
    case 'frameBack':
      seek(time - frame)
      return true
    case 'frameForward':
      seek(time + frame)
      return true
    case 'secondBack':
      seek(time - 1)
      return true
    case 'secondForward':
      seek(time + 1)
      return true
    case 'nudgeLeft':
    case 'nudgeRight':
    case 'nudgeLeftMore':
    case 'nudgeRightMore': {
      const primary = selection[0]
      if (!primary) return false
      const hit = findClip(project, primary)!
      const frames = action.endsWith('More') ? 10 : 1
      const dir = action.startsWith('nudgeLeft') ? -1 : 1
      const plan = planMove(project, primary, selection, hit.clip.start + dir * frames * frame)
      if (!plan.ok || !plan.ops.length) return false
      s.apply(plan.ops, 'Nudge')
      return true
    }
    case 'prevEdit':
      seek(prevEditPoint(project, time))
      return true
    case 'nextEdit':
      seek(nextEditPoint(project, time))
      return true
    case 'home':
      seek(0)
      return true
    case 'end':
      seek(projectDuration(project))
      return true
    case 'shuttleBack':
    case 'shuttleStop':
    case 'shuttleForward': {
      const rate = nextShuttleRate(ui.shuttleRate, action)
      ui.setShuttleRate(rate)
      s.setPlaying(rate === 1)
      return true
    }
    case 'playPause': {
      const on = !(s.playing || ui.shuttleRate !== 0)
      ui.setShuttleRate(on ? 1 : 0)
      s.setPlaying(on)
      return true
    }
    case 'zoomIn':
      s.setZoom(s.zoom * ZOOM_STEP)
      return true
    case 'zoomOut':
      s.setZoom(s.zoom / ZOOM_STEP)
      return true
    case 'zoomFit':
      s.setZoom(fitZoom(projectDuration(project), opts.viewportWidth))
      return true
    case 'toggleSnap':
      ui.setSnapping(!ui.snapping)
      return true
    case 'deselect':
      if (!selection.length) return false
      s.select([])
      return true
    case 'selectAll':
      s.select(project.tracks.flatMap((t) => (t.locked ? [] : t.clips.map((c) => c.id))))
      return true
  }
}

function stopShuttle(): void {
  const ui = useTimelineUi.getState()
  if (ui.shuttleRate !== 0 && ui.shuttleRate !== 1) ui.setShuttleRate(0)
}
