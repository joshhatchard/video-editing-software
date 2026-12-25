/// <reference lib="dom" />
import { _electron as electron, expect, test } from '@playwright/test'

test('the editor fits the window: nothing pushes the page wider than the viewport', async () => {
  const app = await electron.launch({
    args: ['.', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: { ...process.env, CUTROOM_AI: 'mock' },
  })
  const win = await app.firstWindow()
  await win.setViewportSize({ width: 1440, height: 900 })
  await expect(win.getByTestId('timeline')).toBeVisible()
  const { scrollWidth, innerWidth } = await win.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth)
  expect(await win.evaluate(() => typeof window.api.files.pathFor)).toBe('function')
  await app.close()
})
