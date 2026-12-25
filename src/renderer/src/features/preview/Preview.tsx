import { useEffect, useRef } from 'react'
import { useEditor } from '../../store/editor'
import { drawFrame } from '../../compositor/drawFrame'
import type { FrameSource } from '../../compositor/types'
import { formatTime } from '../../lib/utils'

const emptySource: FrameSource = { frame: () => null, prepare: async () => undefined }

/** WS3 owns this file. Shell placeholder: draws the frame at the playhead into a 9:16 canvas. */
export function Preview() {
  const canvas = useRef<HTMLCanvasElement>(null)
  const project = useEditor((s) => s.project)
  const time = useEditor((s) => s.time)
  const { width, height } = project.settings

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (ctx) drawFrame({ ctx, width, height, project, time, frames: emptySource })
  }, [project, time, width, height])

  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-4">
      <canvas
        ref={canvas}
        width={width}
        height={height}
        data-testid="preview-canvas"
        className="max-h-full max-w-full rounded-lg border border-line shadow-2xl"
        style={{ aspectRatio: `${width} / ${height}`, height: '100%' }}
      />
      <div className="text-xs tabular-nums text-muted">{formatTime(time)}</div>
    </div>
  )
}
