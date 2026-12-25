import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeMediaClip, fakeProject } from '@shared/engine/testing'
import type { ExportPreset, Project, RenderJob } from '@shared/schema'
import { abortError, type FfmpegProcess, type RunFfmpeg } from './ffmpeg'
import { partialPath, runRender, type FrameProducer, type RenderDeps } from './job'

const preset: ExportPreset = {
  width: 8,
  height: 8,
  fps: 10,
  crf: 20,
  audioBitrateKbps: 128,
  container: 'mp4',
}

function tinyProject(seconds = 1): Project {
  const p = fakeProject()
  p.settings = { ...p.settings, width: 8, height: 8, fps: 10 }
  p.tracks[0]!.clips = [fakeMediaClip({ id: 'c', start: 0, duration: seconds, sourceIn: 0 })]
  return p
}

/** Fake ffmpeg: the encoder "writes" the output file when stdin closes; records every call. */
function fakeFfmpeg(opts: { failEncode?: boolean } = {}) {
  const calls: { args: string[]; bytes: number }[] = []
  const run: RunFfmpeg = (args, o = {}) => {
    const call = { args, bytes: 0 }
    calls.push(call)
    let finish!: () => void
    let fail!: (e: Error) => void
    const done = new Promise<void>((res, rej) => {
      finish = res
      fail = rej
    })
    done.catch(() => undefined)
    o.signal?.addEventListener('abort', () => fail(abortError()))
    const out = args[args.length - 1]!
    if (!o.stdin) {
      o.onProgress?.(0.5)
      writeFileSync(out, 'wav')
      queueMicrotask(finish)
    }
    const proc: FfmpegProcess = {
      done,
      write: async (chunk) => {
        if (o.signal?.aborted) throw abortError()
        call.bytes += chunk.byteLength
      },
      end: () => {
        if (opts.failEncode) fail(new Error('ffmpeg failed (1): x264 exploded'))
        else {
          writeFileSync(out, 'mp4')
          finish()
        }
      },
    }
    return proc
  }
  return { run, calls }
}

function fakeFrames(opts: { bytes?: number; onFrame?: (i: number) => void } = {}) {
  const times: number[] = []
  let closed = false
  const producer: FrameProducer = {
    frame: async (i, t) => {
      times.push(t)
      opts.onFrame?.(i)
      return new Uint8Array(opts.bytes ?? 8 * 8 * 4)
    },
    close: async () => {
      closed = true
    },
  }
  return { producer, times, isClosed: () => closed }
}

describe('runRender', () => {
  let dir = ''
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'cutroom-job-'))
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  const job = (): RenderJob => ({
    id: 'job_1',
    projectId: 'prj',
    outputPath: join(dir, 'reel.mp4'),
    preset,
    status: 'queued',
    progress: 0,
  })

  function deps(ff: ReturnType<typeof fakeFfmpeg>, frames: ReturnType<typeof fakeFrames>): RenderDeps {
    return { runFfmpeg: ff.run, openFrames: async () => frames.producer, tempRoot: dir, now: () => 'T' }
  }

  it('mixes audio, streams every frame, finishes and renames the file', async () => {
    const ff = fakeFfmpeg()
    const frames = fakeFrames()
    const updates: RenderJob[] = []
    const result = await runRender(
      job(),
      tinyProject(1),
      deps(ff, frames),
      new AbortController().signal,
      (j) => updates.push(j),
    )
    expect(result.status).toBe('done')
    expect(result.progress).toBe(1)
    expect(result.finishedAt).toBe('T')
    expect(frames.times).toEqual([0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9])
    expect(ff.calls).toHaveLength(2)
    expect(ff.calls[1]!.bytes).toBe(10 * 8 * 8 * 4)
    expect(existsSync(join(dir, 'reel.mp4'))).toBe(true)
    expect(existsSync(partialPath(join(dir, 'reel.mp4')))).toBe(false)
    expect(frames.isClosed()).toBe(true)

    const statuses = [...new Set(updates.map((u) => u.status))]
    expect(statuses).toEqual(['mixing-audio', 'rendering-frames', 'encoding', 'done'])
    for (let i = 1; i < updates.length; i++)
      expect(updates[i]!.progress).toBeGreaterThanOrEqual(updates[i - 1]!.progress)
  })

  it('cancels mid-render, kills ffmpeg and leaves no partial file', async () => {
    const ff = fakeFfmpeg()
    const ctrl = new AbortController()
    const frames = fakeFrames({ onFrame: (i) => i === 4 && ctrl.abort() })
    const result = await runRender(job(), tinyProject(1), deps(ff, frames), ctrl.signal, () => undefined)
    expect(result.status).toBe('cancelled')
    expect(existsSync(join(dir, 'reel.mp4'))).toBe(false)
    expect(existsSync(partialPath(join(dir, 'reel.mp4')))).toBe(false)
    expect(frames.isClosed()).toBe(true)
  })

  it('reports ffmpeg errors as a failed job', async () => {
    const ff = fakeFfmpeg({ failEncode: true })
    const result = await runRender(
      job(),
      tinyProject(1),
      deps(ff, fakeFrames()),
      new AbortController().signal,
      () => undefined,
    )
    expect(result.status).toBe('failed')
    expect(result.error).toContain('x264 exploded')
    expect(existsSync(join(dir, 'reel.mp4'))).toBe(false)
  })

  it('fails clearly when a frame has the wrong size', async () => {
    const ff = fakeFfmpeg()
    const result = await runRender(
      job(),
      tinyProject(1),
      deps(ff, fakeFrames({ bytes: 12 })),
      new AbortController().signal,
      () => undefined,
    )
    expect(result.status).toBe('failed')
    expect(result.error).toMatch(/Frame 0 is 12 bytes, expected 256/)
  })

  it('fails when the render window cannot start', async () => {
    const ff = fakeFfmpeg()
    const d: RenderDeps = {
      runFfmpeg: ff.run,
      openFrames: async () => {
        throw new Error('Could not start the export renderer: boom')
      },
      tempRoot: dir,
    }
    const result = await runRender(job(), tinyProject(1), d, new AbortController().signal, () => undefined)
    expect(result).toMatchObject({ status: 'failed', error: 'Could not start the export renderer: boom' })
  })
})
