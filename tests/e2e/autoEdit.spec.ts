/// <reference lib="dom" />
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { _electron as electron, expect, test } from '@playwright/test'
import ffmpegPath from 'ffmpeg-static'

interface ProjectLike {
  media: { name: string }[]
  tracks: { main: boolean; clips: unknown[] }[]
}
interface Hook {
  useEditor: {
    getState(): {
      project: ProjectLike
      chat: { role: string; text: string }[]
      replace(next: ProjectLike, label: string): void
    }
  }
}

function makeClip(dir: string, name: string, seconds: number): string {
  const out = join(dir, name)
  execFileSync(ffmpegPath as unknown as string, [
    '-y',
    '-loglevel',
    'error',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=size=540x960:rate=30:duration=${seconds}`,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=300:duration=${seconds}`,
    '-shortest',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    out,
  ])
  return out
}

test('Auto edit on imported footage keeps the footage, the bin and the window', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cutroom-autoedit-'))
  const clips = [makeClip(dir, 'take one.mp4', 4), makeClip(dir, 'take two.mp4', 3)]
  const app = await electron.launch({
    args: ['.', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: { ...process.env, CUTROOM_AI: 'mock', CUTROOM_E2E: '1' },
  })
  const win = await app.firstWindow()
  const pageErrors: string[] = []
  win.on('pageerror', (e) => pageErrors.push(e.message))
  await expect(win.getByTestId('timeline')).toBeVisible()

  // Import the way the media bin does: api.media.import, then add the assets to the project.
  await win.evaluate(async (paths) => {
    const assets = await window.api.media.import(paths, 'footage')
    const { useEditor } = (window as unknown as { __cutroom: Hook }).__cutroom
    const p = useEditor.getState().project
    useEditor.getState().replace({ ...p, media: [...p.media, ...assets] }, 'Import')
  }, clips)
  await expect(win.getByTestId('media-bin')).toContainText('take one.mp4')

  await win.getByRole('button', { name: /auto edit/i }).click()
  // Wait for the turn to finish (the chat gets an assistant reply).
  await expect
    .poll(
      () =>
        win.evaluate(
          () =>
            (window as unknown as { __cutroom: Hook }).__cutroom.useEditor
              .getState()
              .chat.filter((m: { role: string }) => m.role === 'assistant').length,
        ),
      { timeout: 60_000 },
    )
    .toBeGreaterThan(0)

  const state = await win.evaluate(() => {
    const s = (window as unknown as { __cutroom: Hook }).__cutroom.useEditor.getState()
    const main = s.project.tracks.find((t: { main: boolean }) => t.main)
    return {
      media: s.project.media.map((m: { name: string }) => m.name),
      mainClips: main?.clips.length ?? 0,
      reply: s.chat.filter((m: { role: string }) => m.role === 'assistant').at(-1)?.text,
    }
  })
  expect(pageErrors, 'renderer errors').toEqual([])
  expect(state.media).toEqual(['take one.mp4', 'take two.mp4'])
  expect(state.mainClips, `main track after Auto edit (reply: ${state.reply})`).toBeGreaterThan(0)
  await expect(win.getByTestId('timeline')).toBeVisible()
  await expect(win.getByTestId('media-bin')).toContainText('take one.mp4')
  await app.close()
})
