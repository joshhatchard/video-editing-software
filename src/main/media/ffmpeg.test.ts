import { describe, expect, it } from 'vitest'
import { AbortError, createLimiter, parseFfmpegTime, runTool, ToolError } from './ffmpeg'

const node = process.execPath

describe('parseFfmpegTime', () => {
  it('reads the time= field', () => {
    expect(parseFfmpegTime('frame=  30 fps=0.0 q=28.0 size=0kB time=00:01:02.50 bitrate=0.0kbits/s')).toBe(
      62.5,
    )
    expect(parseFfmpegTime('time=01:00:00.00')).toBe(3600)
  })
  it('ignores lines without a time and negative times', () => {
    expect(parseFfmpegTime('Stream #0:0: Video: h264')).toBeNull()
    expect(parseFfmpegTime('time=-00:00:00.02')).toBeNull()
  })
})

describe('runTool', () => {
  it('returns stdout and stderr', async () => {
    const r = await runTool(node, ['-e', 'process.stdout.write("hi"); process.stderr.write("warn\\n")'])
    expect(r.stdout.toString()).toBe('hi')
    expect(r.stderr).toBe('warn\n')
  })
  it('passes arguments without a shell', async () => {
    const tricky = 'a b; rm -rf / && "$(x)"'
    const r = await runTool(node, ['-e', 'process.stdout.write(process.argv[1])', tricky])
    expect(r.stdout.toString()).toBe(tricky)
  })
  it('streams stdout and stderr lines when asked', async () => {
    const chunks: string[] = []
    const lines: string[] = []
    const r = await runTool(
      node,
      ['-e', 'process.stdout.write("abc"); process.stderr.write("one\\rtwo\\nthree")'],
      {
        onStdout: (c) => chunks.push(c.toString()),
        onStderrLine: (l) => lines.push(l),
      },
    )
    expect(chunks.join('')).toBe('abc')
    expect(r.stdout.length).toBe(0)
    expect(lines).toEqual(['one', 'two', 'three'])
  })
  it('rejects with ToolError on a non-zero exit', async () => {
    const err = await runTool(node, ['-e', 'console.error("boom"); process.exit(3)']).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ToolError)
    expect((err as ToolError).code).toBe(3)
    expect((err as ToolError).message).toContain('boom')
  })
  it('kills the process and rejects with AbortError on abort', async () => {
    const ac = new AbortController()
    const p = runTool(node, ['-e', 'setTimeout(() => {}, 10000)'], { signal: ac.signal })
    setTimeout(() => ac.abort(), 50)
    await expect(p).rejects.toBeInstanceOf(AbortError)
  })
  it('rejects at once if already aborted', async () => {
    const ac = new AbortController()
    ac.abort()
    await expect(runTool(node, ['-e', ''], { signal: ac.signal })).rejects.toBeInstanceOf(AbortError)
  })
})

describe('createLimiter', () => {
  it('never runs more than n tasks at once and keeps results in order', async () => {
    const limit = createLimiter(2)
    let active = 0
    let max = 0
    const task = (v: number) => () =>
      new Promise<number>((r) => {
        active++
        max = Math.max(max, active)
        setTimeout(() => {
          active--
          r(v)
        }, 10)
      })
    const out = await Promise.all([1, 2, 3, 4, 5].map((v) => limit(task(v))))
    expect(out).toEqual([1, 2, 3, 4, 5])
    expect(max).toBe(2)
  })
  it('keeps going after a task fails', async () => {
    const limit = createLimiter(1)
    const a = limit(() => Promise.reject(new Error('x')))
    const b = limit(() => Promise.resolve(2))
    await expect(a).rejects.toThrow('x')
    await expect(b).resolves.toBe(2)
  })
})
