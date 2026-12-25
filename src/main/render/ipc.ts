import { newId } from '@shared/engine'
import { ExportPreset, Project, type RenderJob } from '@shared/schema'
import { emit, handle } from '../ipc'
import { ffmpegPath } from '../paths'
import { createFfmpegRunner } from './ffmpeg'
import { runRender, type RenderDeps } from './job'
import { openRenderWindow } from './renderWindow'

/**
 * WS7 export. `render.start` validates, returns a queued RenderJob at once and runs the export in the
 * background: audio mix (ffmpeg) → frames drawn by the shared drawFrame() in a hidden window → libx264/AAC MP4
 * with +faststart. Every change is pushed as `renderProgress`. `render.cancel` stops it and removes the
 * partial file.
 */
const active = new Map<string, AbortController>()

export function registerRenderIpc(deps?: Partial<RenderDeps>): void {
  const full = (): RenderDeps => ({
    runFfmpeg: createFfmpegRunner(ffmpegPath()),
    openFrames: openRenderWindow,
    ...deps,
  })

  handle('render', {
    start: async (projectIn, outputPath, presetIn) => {
      const project = Project.parse(projectIn)
      const preset = ExportPreset.parse(presetIn)
      if (!outputPath || !/\.mp4$/i.test(outputPath)) throw new Error('Export needs an .mp4 file path')
      const job: RenderJob = {
        id: newId('job'),
        projectId: project.id,
        outputPath,
        preset,
        status: 'queued',
        progress: 0,
      }
      const controller = new AbortController()
      active.set(job.id, controller)
      emit('renderProgress', job)
      void runRender(job, project, full(), controller.signal, (j) => emit('renderProgress', j)).finally(() =>
        active.delete(job.id),
      )
      return job
    },
    cancel: async (jobId) => {
      active.get(jobId)?.abort()
    },
  })
}
