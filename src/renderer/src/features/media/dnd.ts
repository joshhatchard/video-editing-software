import type { EditOp, MediaAsset } from '@shared/schema'
import { api } from '../../lib/api'
import { useEditor } from '../../store/editor'
import { applyError, errorText } from './hooks'
import { addAssets, placeAssetOps } from './mediaLogic'

/**
 * Dragging from the media bin to the timeline. The bin puts this payload on the drag; the timeline's drop handler
 * checks `hasMediaDrag` while dragging over (data can't be read until the drop), then calls `dropMediaAt`.
 */
export const MEDIA_DRAG_TYPE = 'application/x-cutroom-media'

export type MediaDragPayload =
  | { source: 'project'; mediaId: string; name: string }
  | { source: 'library'; libraryItemId: string; name: string }

type DragData = Pick<DataTransfer, 'setData' | 'getData' | 'types' | 'effectAllowed'>

export function setMediaDrag(dt: DragData, payload: MediaDragPayload): void {
  dt.setData(MEDIA_DRAG_TYPE, JSON.stringify(payload))
  dt.setData('text/plain', payload.name)
  dt.effectAllowed = 'copy'
}

export const hasMediaDrag = (dt: Pick<DataTransfer, 'types'>): boolean =>
  Array.from(dt.types).includes(MEDIA_DRAG_TYPE)

/** The payload, or null for anything else (files from the desktop, text, a malformed drag). */
export function readMediaDrag(dt: Pick<DataTransfer, 'getData'>): MediaDragPayload | null {
  try {
    const v = JSON.parse(dt.getData(MEDIA_DRAG_TYPE)) as Partial<Record<string, unknown>>
    const name = typeof v.name === 'string' ? v.name : ''
    if (v.source === 'project' && typeof v.mediaId === 'string')
      return { source: 'project', mediaId: v.mediaId, name }
    if (v.source === 'library' && typeof v.libraryItemId === 'string')
      return { source: 'library', libraryItemId: v.libraryItemId, name }
  } catch {
    // not ours
  }
  return null
}

/** Which kind of track the drop landed on, if the timeline knows. Overrides the role's default placement. */
export type DropTarget = 'main' | 'overlay' | 'audio'

/** The ops to place an asset where it was dropped. Music dropped on an audio track still goes in as music. */
export function dropOps(asset: MediaAsset, time: number, target?: DropTarget): EditOp[] {
  const ops = placeAssetOps(asset, time)
  if (!target) return ops
  return ops.map((op) => {
    if (op.op !== 'insertMedia') return op
    // A sound can't go on a video track; anything visual dropped on an audio track keeps only its sound.
    const placement = asset.kind === 'audio' ? 'audio' : target
    return { ...op, placement }
  })
}

/**
 * Put a dragged item on the timeline at `time` (seconds). Library clips become project media first.
 * Returns an error sentence for the UI, or null when it worked.
 */
export async function dropMediaAt(
  payload: MediaDragPayload,
  time: number,
  target?: DropTarget,
): Promise<string | null> {
  try {
    let asset: MediaAsset | undefined
    if (payload.source === 'project') {
      asset = useEditor.getState().project.media.find((m) => m.id === payload.mediaId)
      if (!asset) return 'That file is no longer in this reel.'
    } else {
      const fromLibrary = await api.library.toAsset(payload.libraryItemId)
      const { project, replace } = useEditor.getState()
      const next = addAssets(project, [fromLibrary])
      asset =
        next.added[0] ??
        project.media.find((m) => m.path === fromLibrary.path && m.role === fromLibrary.role) ??
        fromLibrary
      if (next.added.length) replace(next.project, `Import ${fromLibrary.name}`)
    }
    return applyError(useEditor.getState().apply(dropOps(asset, time, target), `Add ${asset.name}`))
  } catch (err) {
    return errorText(err)
  }
}
