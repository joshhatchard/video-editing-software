import { mkdtemp, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Project, RenderJob, RenderStatus } from '@shared/schema'
import { defaultMixOptions, planAudio, type AudioMixOptions } from './audioMix'
import { audioMixArgs, encodeArgs, frameTime, planFrames, type FramePlan } from './ffmpegArgs'
import { abortError, type RunFfmpeg } from './ffmpeg'

/** Draws frames. In the app this is the hidden render window running drawFrame(); tests pass a fake. */
export interface FrameProducer {
  /** RGBA bytes, `sourceWidth × sourceHeight × 4`, for timeline time `time`. */
  frame(index: number, time: number): Promise<Uint8Array>
  close(): Promise<void>
}

export interface RenderDeps {
  runFfmpeg: RunFfmpeg
  openFrames(project: Project, plan: FramePlan, signal: AbortSignal): Promise<FrameProducer>
  /** x264 speed preset; defaults to `medium`. */
  x264Preset?: string
  mixOptions?: (project: Project) => AudioMixOptions
  /** Folder for the temporary WAV; defaults to the OS temp dir. */
  tempRoot?: string
  now?: () => string
}

/**
 * Overall progress is split across the stages so the bar moves steadily:
 * audio mix 0–8 %, frames 8–97 %, finishing the file (moov atom moved to the front) 97–100 %.
 */
export const STAGE = { audio: [0, 0.08], frames: [0.08, 0.97], finish: [0.97, 1] } as const
const within = (stage: readonly [number, number], f: number): number =>
  stage[0] + (stage[1] - stage[0]) * Math.min(1, Math.max(0, f))

/** Where ffmpeg writes until the export finishes; renamed to the real name only on success. */
export const partialPath = (outputPath: string): string => `${outputPath}.part`

/**
 * Runs one export end to end and reports every change through `onUpdate`.
 * Never throws: the returned job ends `done`, `failed` (with `error`) or `cancelled`.
 */
export async function runRender(
  initial: RenderJob,
  project: Project,
  deps: RenderDeps,
  signal: AbortSignal,
  onUpdate: (job: RenderJob) => void,
): Promise<RenderJob> {
  const now = deps.now ?? (() => new Date().toISOString())
  let job: RenderJob = { ...initial, startedAt: initial.startedAt ?? now() }
  const update = (status: RenderStatus, progress: number, extra: Partial<RenderJob> = {}): void => {
    job = { ...job, status, progress: Math.max(job.progress, progress), ...extra }
    onUpdate(job)
  }
  // Progress events are throttled to whole-percent steps so IPC isn't flooded.
  let lastPct = -1
  const tick = (status: RenderStatus, progress: number): void => {
    const pct = Math.floor(progress * 100)
    if (pct === lastPct && status === job.status) return
    lastPct = pct
    update(status, progress)
  }

  const part = partialPath(job.outputPath)
  let tmp: string | null = null
  let frames: FrameProducer | null = null
  try {
    const check = (): void => {
      if (signal.aborted) throw abortError()
    }
    check()
    const plan = planFrames(project, job.preset)
    const mixOpts = (deps.mixOptions ?? defaultMixOptions)(project)
    tmp = await mkdtemp(join(deps.tempRoot ?? tmpdir(), 'cutroom-render-'))

    // 1. Audio mix → WAV.
    update('mixing-audio', STAGE.audio[0])
    const wav = join(tmp, 'mix.wav')
    const audio = planAudio(project)
    const mix = deps.runFfmpeg(audioMixArgs(audio, wav, mixOpts), {
      signal,
      onProgress: (t) => tick('mixing-audio', within(STAGE.audio, t / Math.max(audio.duration, 0.001))),
    })
    await mix.done
    check()

    // 2. Frames → encoder (video encodes while frames arrive).
    update('rendering-frames', STAGE.frames[0])
    frames = await deps.openFrames(project, plan, signal)
    check()
    const enc = deps.runFfmpeg(
      encodeArgs({
        frames: plan,
        preset: job.preset,
        audioWav: wav,
        outPath: part,
        x264Preset: deps.x264Preset,
      }),
      { signal, stdin: true },
    )
    // Draw frame i+1 while frame i is being written.
    const draw = (i: number): Promise<Uint8Array> => {
      const p = frames!.frame(i, frameTime(i, plan.fps))
      p.catch(() => undefined) // awaited below; avoid an unhandled rejection if we bail out first
      return p
    }
    let next = draw(0)
    for (let i = 0; i < plan.frameCount; i++) {
      const rgba = await next
      check()
      if (i + 1 < plan.frameCount) next = draw(i + 1)
      const expected = plan.sourceWidth * plan.sourceHeight * 4
      if (rgba.byteLength !== expected)
        throw new Error(`Frame ${i} is ${rgba.byteLength} bytes, expected ${expected}`)
      try {
        await enc.write(rgba)
      } catch (writeErr) {
        await enc.done // ffmpeg's own error explains a broken pipe better
        throw writeErr
      }
      tick('rendering-frames', within(STAGE.frames, (i + 1) / plan.frameCount))
    }
    // 3. Finish the file.
    update('encoding', STAGE.finish[0])
    enc.end()
    await enc.done
    check()
    await rename(part, job.outputPath)
    update('done', 1, { finishedAt: now() })
  } catch (err) {
    await rm(part, { force: true }).catch(() => undefined)
    if (signal.aborted || (err as Error).name === 'AbortError') {
      job = { ...job, status: 'cancelled', finishedAt: now() }
    } else {
      job = { ...job, status: 'failed', error: (err as Error).message, finishedAt: now() }
    }
    onUpdate(job)
  } finally {
    await frames?.close().catch(() => undefined)
    if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => undefined)
  }
  return job
}
