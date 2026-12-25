import type { CaptionTrack, Project, TextClip } from '@shared/schema'
import { DEFAULT_TRANSFORM, TextStyle } from '@shared/schema'
import { fakeAsset, fakeMediaClip, fakeProject } from '@shared/engine/testing'
import type { DrawContext, FrameSource } from '../types'
import { FakeContext, fakeImage } from './fakeCanvas'

/** Frame source that returns a sized fake image per request and remembers what was asked for. */
export class FakeFrames implements FrameSource {
  requests: { mediaId: string; sourceTime: number }[] = []
  constructor(
    private size: Record<string, [number, number]> = {},
    private missing = new Set<string>(),
  ) {}
  frame(mediaId: string, sourceTime: number): CanvasImageSource | null {
    this.requests.push({ mediaId, sourceTime })
    if (this.missing.has(mediaId)) return null
    const [w, h] = this.size[mediaId] ?? [1080, 1920]
    return fakeImage(w, h, `${mediaId}@${sourceTime.toFixed(3)}`)
  }
  async prepare(): Promise<void> {}
}

export function dcFor(project: Project, time: number, frames: FrameSource = new FakeFrames()) {
  const fake = new FakeContext(project.settings.width, project.settings.height)
  const dc: DrawContext = {
    ctx: fake.asContext,
    width: project.settings.width,
    height: project.settings.height,
    project,
    time,
    frames,
  }
  return { dc, fake }
}

/** Main track: clip_a 0–5 s (source 0–5) then clip_b 5–10 s (source 20–25), both from med_a. */
export function twoClipProject(): Project {
  const p = fakeProject()
  p.tracks[0]!.clips = [
    fakeMediaClip({ id: 'clip_a', start: 0, duration: 5, sourceIn: 0 }),
    fakeMediaClip({ id: 'clip_b', start: 5, duration: 5, sourceIn: 20 }),
  ]
  return p
}

export const style = (over: Partial<TextStyle> = {}): TextStyle => ({ ...TextStyle.parse({}), ...over })

export function textClip(over: Partial<TextClip> = {}): TextClip {
  return {
    id: 'txt_1',
    type: 'text',
    role: 'text',
    text: 'Hello world',
    start: 0,
    duration: 4,
    style: style(),
    transform: DEFAULT_TRANSFORM,
    animationIn: 'none',
    animationOut: 'none',
    ...over,
  }
}

export function captionTrack(over: Partial<CaptionTrack> = {}): CaptionTrack {
  return {
    id: 'cap_1',
    enabled: true,
    mode: 'word',
    style: style({ shadow: false }),
    highlightColor: '#ffe600',
    y: 0.72,
    maxWordsPerCue: 3,
    animation: 'none',
    manuallyEdited: false,
    cues: [
      {
        id: 'cue_1',
        start: 0,
        end: 1.5,
        text: 'this is wild',
        words: [
          { text: 'this', start: 0, end: 0.4 },
          { text: 'is', start: 0.5, end: 0.8 },
          { text: 'wild', start: 0.9, end: 1.4 },
        ],
      },
      { id: 'cue_2', start: 2, end: 3, text: 'no way', words: [] },
    ],
    ...over,
  }
}

export { fakeAsset, fakeMediaClip, fakeProject }
