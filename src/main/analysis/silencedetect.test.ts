import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, describe, expect, it } from 'vitest'
import { buildSilenceDetectArgs, detectSilences, parseSilenceDetect } from './silencedetect'

describe('parseSilenceDetect', () => {
  it('reads start/end pairs', () => {
    const stderr = [
      'Input #0, wav, from x.wav:',
      '[silencedetect @ 0x6000] silence_start: 1.00113',
      '[silencedetect @ 0x6000] silence_end: 2.00454 | silence_duration: 1.00342',
      '[silencedetect @ 0x6000] silence_start: -0.0021',
      '[silencedetect @ 0x6000] silence_end: 0.5 | silence_duration: 0.502',
    ].join('\n')
    expect(parseSilenceDetect(stderr)).toEqual([
      { start: 1.001, end: 2.005 },
      { start: 0, end: 0.5 },
    ])
  })

  it('closes a silence that runs to the end of the file', () => {
    expect(parseSilenceDetect('silence_start: 8.5\n', 10)).toEqual([{ start: 8.5, end: 10 }])
    expect(parseSilenceDetect('silence_start: 8.5\n')).toEqual([])
  })

  it('clamps to the duration and ignores junk', () => {
    expect(parseSilenceDetect('silence_start: 9\nsilence_end: 10.02\nsilence_end: 3\n', 10)).toEqual([
      { start: 9, end: 10 },
    ])
  })
})

describe('buildSilenceDetectArgs', () => {
  it('decodes only audio and passes the threshold and duration', () => {
    const args = buildSilenceDetectArgs('/in.mov', { thresholdDb: -38, minDuration: 0.15 })
    expect(args).toContain('/in.mov')
    expect(args).toContain('silencedetect=noise=-38dB:d=0.15')
    expect(args.slice(-3)).toEqual(['-f', 'null', '-'])
    expect(args).toContain('-vn')
  })
})

const ffmpeg = ffmpegStatic as unknown as string | null
const haveFfmpeg = !!ffmpeg && existsSync(ffmpeg)

describe.skipIf(!haveFfmpeg)('detectSilences with real ffmpeg', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cutroom-ws5-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  // 1 s tone, 1 s silence, 1 s tone, 0.2 s silence, 1 s tone, 1 s silence (to the end).
  const wav = join(dir, 'tone-gaps.wav')
  const segs: [kind: 'tone' | 'gap', len: number][] = [
    ['tone', 1],
    ['gap', 1],
    ['tone', 1],
    ['gap', 0.2],
    ['tone', 1],
    ['gap', 1],
  ]

  it('finds the generated silences', async () => {
    const inputs = segs.flatMap(([kind, len]) => [
      '-f',
      'lavfi',
      '-t',
      String(len),
      '-i',
      kind === 'tone' ? 'sine=frequency=440:sample_rate=16000' : 'anullsrc=r=16000:cl=mono',
    ])
    const filter =
      segs.map((_, i) => `[${i}:a]aformat=sample_rates=16000:channel_layouts=mono[a${i}]`).join(';') +
      ';' +
      segs.map((_, i) => `[a${i}]`).join('') +
      `concat=n=${segs.length}:v=0:a=1[out]`
    const r = spawnSync(ffmpeg!, [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      ...inputs,
      '-filter_complex',
      filter,
      '-map',
      '[out]',
      wav,
    ])
    expect(r.status, String(r.stderr)).toBe(0)

    const found = await detectSilences(ffmpeg!, wav, { thresholdDb: -38, minDuration: 0.15, duration: 5.2 })
    expect(found).toHaveLength(3)
    expect(found[0]!.start).toBeCloseTo(1, 1)
    expect(found[0]!.end).toBeCloseTo(2, 1)
    expect(found[1]!.end - found[1]!.start).toBeCloseTo(0.2, 1)
    expect(found[2]!.start).toBeCloseTo(4.2, 1)
    expect(found[2]!.end).toBeCloseTo(5.2, 1)
  })

  it('rejects when the file has no audio or does not exist', async () => {
    await expect(
      detectSilences(ffmpeg!, join(dir, 'missing.wav'), { thresholdDb: -38, minDuration: 0.15 }),
    ).rejects.toThrow(/exited with code/)
  })

  it('can be cancelled', async () => {
    const ac = new AbortController()
    ac.abort()
    await expect(
      detectSilences(ffmpeg!, wav, { thresholdDb: -38, minDuration: 0.15, signal: ac.signal }),
    ).rejects.toThrow(/cancelled/)
  })
})
