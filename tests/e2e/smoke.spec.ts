/// <reference lib="dom" />
import { _electron as electron, expect, test } from '@playwright/test'

test('app opens with the editor layout and a working IPC bridge', async () => {
  const app = await electron.launch({
    args: ['.', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: { ...process.env, CUTROOM_AI: 'mock' },
  })
  const win = await app.firstWindow()
  await expect(win.getByTestId('preview-canvas')).toBeVisible()
  await expect(win.getByTestId('timeline')).toBeVisible()
  await expect(win.getByTestId('ai-chat')).toBeVisible()
  const providers = await win.evaluate(() => window.api.ai.providers())
  expect(providers.find((p) => p.id === 'mock')?.available).toBe(true)
  const project = await win.evaluate(() => window.api.project.create({ name: 'E2E', aspect: '9:16' }))
  expect(project.settings).toMatchObject({ width: 1080, height: 1920 })
  await app.close()
})
