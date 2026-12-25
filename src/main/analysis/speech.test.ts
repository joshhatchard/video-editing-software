import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ffmpegStatic from 'ffmpeg-static'
import { afterAll, describe, expect, it } from 'vitest'
import { CUT_PRESETS, presetSettings, type CutAggressiveness } from '@shared/analysis'
import { fakeAsset } from '@shared/engine/testing'
import { runAnalysis } from './run'
import { scoreCuts } from './speechEval'
import { buildSpeech, hasEspeak, script } from './speechFixture'

/**
 * Auto-cut on real (generated) speech: espeak-ng words with known timings, room tone, quiet words,
 * transcript timing errors, and scripted fumbles. `*word` should be cut, `(um)` is heard but missing from
 * the transcript, `_word` is quiet, `[0.8]` is a pause. Skipped where espeak-ng isn't installed.
 */
const SCRIPTS = {
  desk:
    '[0.9] *So *um *today *I *want *to *show *you *how *I- [0.7] So today I want to show you my new desk setup. [1.2] ' +
    '*The The chair is really comfy. [0.6] (um) [0.3] And the lamp is, *like, super bright. [0.5] *I *I I love it. [1.4] ' +
    'This is my favourite _part, [0.4] the _cable _tray. [1.0]',
  fumble:
    '[0.5] This is the best camera for beginners. [0.6] *This *is *the, *uh, *best *cam- [0.8] Anyway, [0.3] *uh, it costs ' +
    'about five hundred dollars. [0.9] You can, [0.25] *you *know, find it cheaper used. [0.4] *th- *th- that is my tip. [1.2] ' +
    '*My *favourite *thing *about *it [0.5] (uh) [0.4] My favourite thing about it is the screen. [0.7] It flips, [0.3] so _you _can _film _yourself. [0.8]',
  fast:
    '*Okay *so *okay *so [0.3] okay so here is the deal. *We *are *going *to [0.3] *um [0.3] we are going to build a shelf. ' +
    '[0.2] First, [0.2] cut the wood. [0.5] Then sand it. [0.2] (uh) [0.3] Then paint it. [0.9]',
}

/** Room tone, transcript timing error, voice and pace. */
const ROOMS = [
  { noiseDb: -65, jitter: 0, voice: 'en-us', wpm: 170, wordGap: 0.06 },
  { noiseDb: -48, jitter: 0.08, voice: 'en-gb', wpm: 190, wordGap: 0.04 },
  { noiseDb: -40, jitter: 0.05, voice: 'en-us+f3', wpm: 210, wordGap: 0.03 },
  { noiseDb: -34, jitter: 0.05, voice: 'en-us+m3', wpm: 160, wordGap: 0.08 },
  // Whisper-style timings: words touch, each running on through the pause after it.
  { noiseDb: -50, jitter: 0.05, voice: 'en-us', wpm: 180, wordGap: 0.05, contiguous: true },
  { noiseDb: -40, jitter: 0.05, voice: 'en-gb+f3', wpm: 200, wordGap: 0.04, contiguous: true },
]

/** Words each preset may leave in on purpose: gentle skips the unsure asides, nobody catches every unheard "um". */
const MAY_MISS: Record<CutAggressiveness, RegExp> = {
  gentle: /^(like,|you|know,|um|uh)@/,
  normal: /^(um|uh)@/,
  tight: /^(um|uh)@/,
}
/** How much of a kept word's edge a cut may take (ms): tight trades a sliver of a word's tail for pace. */
const MAX_CLIP_MS: Record<CutAggressiveness, number> = { gentle: 20, normal: 20, tight: 60 }
const MAX_PAUSE: Record<CutAggressiveness, number> = { gentle: 0.65, normal: 0.4, tight: 0.35 }

const ffmpeg = ffmpegStatic as unknown as string | null
const ready = !!ffmpeg && existsSync(ffmpeg) && hasEspeak()

describe.skipIf(!ready)('auto-cut on generated speech', () => {
  const dir = mkdtempSync(join(tmpdir(), 'cutroom-ws5-speech-'))
  afterAll(() => rmSync(dir, { recursive: true, force: true }))

  for (const [name, text] of Object.entries(SCRIPTS)) {
    ROOMS.forEach((room, ri) => {
      it(`${name}, room ${ri} (noise ${room.noiseDb} dB, timing error ±${room.jitter}s${room.contiguous ? ', words touch' : ''})`, async () => {
        const fx = buildSpeech(ffmpeg!, dir, `${name}-${ri}`, script(text), {
          ...room,
          seed: ri + 3,
          mediaId: 'med_a',
        })
        const asset = { ...fakeAsset('med_a', fx.duration), kind: 'audio' as const, path: fx.wavPath }
        for (const level of ['gentle', 'normal', 'tight'] as CutAggressiveness[]) {
          const res = await runAnalysis({ ffmpegPath: ffmpeg! }, asset, fx.transcript, presetSettings(level))
          const picked = {
            ...res,
            suggestions: res.suggestions.filter((c) => c.confidence >= CUT_PRESETS[level].minConfidence),
          }
          const score = scoreCuts(fx, picked, MAX_CLIP_MS[level] / 1000)
          const label = `${name} room ${ri} ${level}`
          expect(score.clipped, `${label}: kept words a cut reaches into`).toEqual([])
          expect(
            score.missed.filter((m) => !MAY_MISS[level].test(m)),
            `${label}: missed`,
          ).toEqual([])
          expect(score.longestPause, `${label}: longest pause left`).toBeLessThanOrEqual(MAX_PAUSE[level])
          for (let i = 1; i < res.suggestions.length; i++)
            expect(res.suggestions[i]!.sourceStart).toBeGreaterThan(res.suggestions[i - 1]!.sourceEnd)
        }
      }, 60_000)
    })
  }
})
