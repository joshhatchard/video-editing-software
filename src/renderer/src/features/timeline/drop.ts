import type { EditOp, MediaAsset, MediaRole, Track } from '@shared/schema'
import { api } from '../../lib/api'
import { useEditor } from '../../store/editor'
import { MEDIA_DRAG_TYPE, dropMediaAt, dropOps, readMediaDrag, type DropTarget } from '../media/dnd'
import { applyError, errorText } from '../media/hooks'
import { addAssets, droppedPaths, groupDroppedPaths } from '../media/mediaLogic'

/**
 * Dropping onto the timeline: items dragged from the media bin (WS8's payload) and files from the
 * desktop. The bin's helpers decide the ops; the timeline only says when and on which kind of track.
 */

/** Seconds a still takes on the timeline when several dropped files are laid end to end. */
const STILL_SECONDS = 2

/** True while dragging something the timeline can take (a bin item or files). */
export function acceptsDrag(types: readonly string[] | DOMStringList): boolean {
  const list = Array.from(types as ArrayLike<string>)
  return list.includes(MEDIA_DRAG_TYPE) || list.includes('Files')
}

/** Which kind of placement a drop on `track` asks for. Text tracks (or no track) leave it to the item's role. */
export function dropTargetFor(track: Track | undefined): DropTarget | undefined {
  if (!track) return undefined
  if (track.kind === 'audio') return 'audio'
  if (track.kind === 'video') return track.main ? 'main' : 'overlay'
  return undefined
}

/** Ops that lay `assets` end to end from `time`, in the order given. */
export function sequenceOps(assets: readonly MediaAsset[], time: number, target?: DropTarget): EditOp[] {
  const ops: EditOp[] = []
  let t = Math.max(0, time)
  for (const a of assets) {
    ops.push(...dropOps(a, t, target))
    t += a.kind === 'image' || a.duration <= 0 ? STILL_SECONDS : a.duration
  }
  return ops
}

/**
 * Handle a drop. Returns an error sentence for the UI, or null when it worked (or the drop wasn't ours).
 */
export async function handleTimelineDrop(
  dt: Pick<DataTransfer, 'getData' | 'files' | 'types'>,
  time: number,
  target?: DropTarget,
): Promise<string | null> {
  const payload = Array.from(dt.types).includes(MEDIA_DRAG_TYPE) ? readMediaDrag(dt) : null
  if (payload) return dropMediaAt(payload, time, target)
  const files = Array.from(dt.files ?? [])
  if (!files.length) return null
  return dropFilesAt(files, time, target)
}

/** Import files from outside the app, add them to the reel, and place them from `time`. */
export async function dropFilesAt(files: File[], time: number, target?: DropTarget): Promise<string | null> {
  const paths = droppedPaths(files, api?.files?.pathFor)
  if (!paths.length) return "Couldn't read where those files are. Try importing them from the media panel."
  const byRole = groupDroppedPaths(paths)
  const roles = Object.keys(byRole) as MediaRole[]
  if (!roles.length) return 'Those files aren’t video, audio or images Cutroom can use.'
  try {
    const imported: MediaAsset[] = []
    for (const role of roles) imported.push(...(await api.media.import(byRole[role]!, role)))
    const { project, replace } = useEditor.getState()
    const next = addAssets(project, imported)
    if (next.added.length)
      replace(
        next.project,
        next.added.length === 1 ? `Import ${next.added[0]!.name}` : `Import ${next.added.length} files`,
      )
    // Files already in the reel are reused, in the order they were dropped.
    const media = useEditor.getState().project.media
    const byPath = new Map(paths.map((p, i) => [p, i]))
    const assets = imported
      .map((a) => media.find((m) => m.path === a.path && m.role === a.role) ?? a)
      .sort((a, b) => (byPath.get(a.path) ?? 0) - (byPath.get(b.path) ?? 0))
    if (!assets.length) return null
    const label = assets.length === 1 ? `Add ${assets[0]!.name}` : `Add ${assets.length} files`
    return applyError(useEditor.getState().apply(sequenceOps(assets, time, target), label))
  } catch (err) {
    return errorText(err)
  }
}
