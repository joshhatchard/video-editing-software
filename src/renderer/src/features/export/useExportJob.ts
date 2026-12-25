import { useCallback, useEffect, useRef, useState } from 'react'
import type { ExportPreset, Project, RenderJob } from '@shared/schema'
import { api } from '../../lib/api'
import { isFinished } from './presets'

/** Of two updates for the same job, the one further along (a finished job never goes back to running). */
function newer(a: RenderJob | undefined, b: RenderJob): RenderJob {
  if (!a || isFinished(b)) return b
  if (isFinished(a)) return a
  return b.progress >= a.progress ? b : a
}

/** Starts an export and follows its `renderProgress` events. One job at a time per dialog. */
export function useExportJob() {
  const [job, setJob] = useState<RenderJob | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Events can arrive before render.start resolves, so listen from the start and remember them by id.
  const seen = useRef(new Map<string, RenderJob>())
  const current = useRef<string | null>(null)

  useEffect(
    () =>
      api.on.renderProgress((j) => {
        seen.current.set(j.id, newer(seen.current.get(j.id), j))
        if (j.id === current.current) setJob(seen.current.get(j.id)!)
      }),
    [],
  )

  const start = useCallback(async (project: Project, outputPath: string, preset: ExportPreset) => {
    setError(null)
    try {
      const queued = await api.render.start(project, outputPath, preset)
      current.current = queued.id
      setJob(newer(seen.current.get(queued.id), queued))
    } catch (err) {
      setError((err as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''))
    }
  }, [])

  const cancel = useCallback(async () => {
    if (job && !isFinished(job)) await api.render.cancel(job.id)
  }, [job])

  const reset = useCallback(() => {
    current.current = null
    setJob(null)
    setError(null)
  }, [])

  return { job, error, start, cancel, reset, running: !!job && !isFinished(job) }
}
