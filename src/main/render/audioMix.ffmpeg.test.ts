import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeAsset, fakeMediaClip, fakeProject } from '@shared/engine/testing'
import type { Project } from '@shared/schema'
import { defaultMixOptions, planAudio, type AudioMixOptions } from './audioMix'
import { audioMixArgs } from './ffmpegArgs'

/**
 * Runs the real ffmpeg (ffmpeg-static) on tones we generate here, to prove the filtergraph is valid and
 * that ducking and loudness normalisation do what they claim. No downloaded media.
 */
const ffmpeg = ffmpegStatic as unknown as string | null

/** Runs ffmpeg and returns stderr (where analysis filters print). Throws with stderr on failure. */
function ff(args: string[]): string {
  const r = spawnSync(ffmpeg!, args, { encoding: 'utf8' })
  if (r.status !== 0) throw new Error(r.stderr || String(r.error))
  return r.stderr
}
const analyse = (input: string, filter: string): string =>
  ff(['-hide_banner', '-nostats', '-i', input, '-af', filter, '-f', 'null', '-'])

const has = !!ffmpeg && existsSync(ffmpeg)

describe.skipIf(!has)('audio mix with real ffmpeg', () => {
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'cutroom-mix-'))
    // "Speech": 1 kHz tone for 0–2 s, silent 2–4 s.
    ff([
      '-y', '-loglevel', 'error', '-f', 'lavfi',
      '-i', "aevalsrc='if(lt(t,2),0.3*sin(2*PI*1000*t),0)':s=48000:d=4",
      join(dir, 'speech.wav'),
    ]) // prettier-ignore
    // "Music": steady 220 Hz bed for 4 s.
    ff([
      '-y', '-loglevel', 'error', '-f', 'lavfi',
      '-i', 'sine=frequency=220:sample_rate=48000:duration=4', '-af', 'volume=0.5',
      join(dir, 'music.wav'),
    ]) // prettier-ignore
  })
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  function project(): Project {
    const p = fakeProject()
    p.media = [
      { ...fakeAsset('med_speech', 4), kind: 'audio', path: join(dir, 'speech.wav') },
      { ...fakeAsset('med_music', 4), kind: 'audio', role: 'music', path: join(dir, 'music.wav') },
    ]
    p.tracks[0]!.clips = [
      fakeMediaClip({ id: 'sp', mediaId: 'med_speech', start: 0, duration: 4, sourceIn: 0 }),
    ]
    p.tracks[4]!.clips = [
      fakeMediaClip({ id: 'mu', mediaId: 'med_music', start: 0, duration: 4, sourceIn: 0 }),
    ]
    return p
  }

  function mix(p: Project, opts: AudioMixOptions, name: string): string {
    const out = join(dir, name)
    ff(audioMixArgs(planAudio(p), out, opts).filter((a) => a !== 'pipe:1' && a !== '-progress'))
    return out
  }

  /** Mean level (dB) of the 220 Hz music band inside [from, to]. */
  function musicLevel(file: string, from: number, to: number): number {
    const err = analyse(
      file,
      `atrim=${from}:${to},bandpass=f=220:width_type=q:w=8,bandpass=f=220:width_type=q:w=8,volumedetect`,
    )
    const m = /mean_volume:\s*(-?[\d.]+) dB/.exec(err)
    if (!m) throw new Error(err)
    return Number(m[1])
  }

  it('produces a valid mix of exactly the reel length', () => {
    const p = project()
    const out = mix(p, { ...defaultMixOptions(p), loudnessLufs: null }, 'plain.wav')
    const err = analyse(out, 'anull')
    const m = /Duration: 00:00:(\d+\.\d+)/.exec(err)
    expect(Number(m?.[1])).toBeCloseTo(4, 1)
  })

  it('ducks music while speech plays and lets it back up after', () => {
    const p = project()
    const out = mix(p, { ...defaultMixOptions(p), loudnessLufs: null }, 'ducked.wav')
    const during = musicLevel(out, 0.6, 1.8)
    const after = musicLevel(out, 2.8, 3.9)
    expect(after - during).toBeGreaterThan(6)

    const flat = mix(
      p,
      {
        ...defaultMixOptions(p),
        loudnessLufs: null,
        ducking: { ...defaultMixOptions(p).ducking, enabled: false },
      },
      'flat.wav',
    )
    expect(Math.abs(musicLevel(flat, 2.8, 3.9) - musicLevel(flat, 0.6, 1.8))).toBeLessThan(1.5)
  })

  it('normalises loudness to about -14 LUFS', () => {
    const p = project()
    p.tracks[0]!.clips = []
    p.tracks[4]!.clips[0]!.duration = 4
    const out = mix(p, defaultMixOptions(p), 'loud.wav')
    const err = analyse(out, 'ebur128')
    const m = /I:\s*(-?[\d.]+) LUFS\s*\n\s*Threshold/.exec(err)
    expect(m).not.toBeNull()
    expect(Math.abs(Number(m![1]) + 14)).toBeLessThan(2)
  })
})
