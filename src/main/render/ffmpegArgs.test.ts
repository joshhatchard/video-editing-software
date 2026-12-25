import { describe, expect, it } from 'vitest'
import { fakeProject } from '@shared/engine/testing'
import type { ExportPreset } from '@shared/schema'
import { defaultMixOptions, planAudio } from './audioMix'
import { audioMixArgs, encodeArgs, frameTime, parseProgress, planFrames } from './ffmpegArgs'

const preset: ExportPreset = {
  width: 1080,
  height: 1920,
  fps: 30,
  crf: 20,
  audioBitrateKbps: 192,
  container: 'mp4',
}

describe('planFrames', () => {
  it('counts frames from the reel length and keeps sizes even', () => {
    const p = fakeProject() // one 30 s clip
    const f = planFrames(p, { ...preset, width: 721, height: 1281 })
    expect(f.frameCount).toBe(900)
    expect(f).toMatchObject({ sourceWidth: 1080, sourceHeight: 1920, width: 720, height: 1280 })
    expect(frameTime(45, 30)).toBe(1.5)
  })

  it('always renders at least one frame', () => {
    const p = fakeProject()
    p.tracks[0]!.clips = []
    expect(planFrames(p, preset).frameCount).toBe(1)
  })
})

describe('audioMixArgs', () => {
  it('reads every input once and writes 16-bit stereo WAV with progress on stdout', () => {
    const p = fakeProject()
    const args = audioMixArgs(planAudio(p), '/tmp/mix.wav', defaultMixOptions(p))
    expect(args.filter((a) => a === '-i')).toHaveLength(1)
    expect(args).toContain('/tmp/med_a.mp4')
    expect(args.slice(-1)).toEqual(['/tmp/mix.wav'])
    expect(args.join(' ')).toContain('-map [aout] -c:a pcm_s16le -ar 48000 -ac 2 -progress pipe:1')
  })
})

describe('encodeArgs', () => {
  it('encodes RGBA from stdin to H.264/AAC MP4 with faststart', () => {
    const p = fakeProject()
    const frames = planFrames(p, preset)
    const args = encodeArgs({ frames, preset, audioWav: '/tmp/mix.wav', outPath: '/out/reel.mp4.part' })
    const s = args.join(' ')
    expect(s).toContain('-f rawvideo -pix_fmt rgba -s 1080x1920 -framerate 30 -i pipe:0 -i /tmp/mix.wav')
    expect(s).toContain('-c:v libx264 -preset medium -crf 20')
    expect(s).toContain('-pix_fmt yuv420p')
    expect(s).toContain('-c:a aac -b:a 192k')
    expect(s).toContain('-t 30')
    expect(s).toContain('-movflags +faststart -f mp4 /out/reel.mp4.part')
  })

  it('scales project-size frames to the preset size', () => {
    const p = fakeProject()
    const small = { ...preset, width: 720, height: 1280, crf: 23 }
    const s = encodeArgs({
      frames: planFrames(p, small),
      preset: small,
      audioWav: 'a.wav',
      outPath: 'o.mp4',
      x264Preset: 'ultrafast',
    }).join(' ')
    expect(s).toContain('-s 1080x1920')
    expect(s).toContain('scale=720:1280:')
    expect(s).toContain('-preset ultrafast -crf 23')
  })
})

describe('parseProgress', () => {
  it('reads out_time_us and the end marker', () => {
    expect(parseProgress('frame=1\nout_time_us=2500000\nprogress=continue\n')).toEqual({
      outTime: 2.5,
      end: false,
    })
    expect(parseProgress('out_time_ms=1000000\nprogress=end\n')).toEqual({ outTime: 1, end: true })
    expect(parseProgress('out_time_us=N/A\n')).toEqual({ outTime: undefined, end: false })
  })
})
