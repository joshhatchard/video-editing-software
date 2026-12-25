/// <reference lib="dom" />
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test'

let app: ElectronApplication
let win: Page

test.beforeAll(async () => {
  app = await electron.launch({
    args: ['.', ...(process.platform === 'linux' ? ['--no-sandbox'] : [])],
    env: { ...process.env, CUTROOM_AI: 'mock' },
  })
  win = await app.firstWindow()
  await expect(win.getByTestId('timeline')).toBeVisible()
})
test.afterAll(async () => app.close())

test('exposes files.pathFor for drag-and-drop', async () => {
  expect(await win.evaluate(() => typeof window.api.files.pathFor)).toBe('function')
})

// The smallest window the app allows (1100x700), a laptop, and a big screen.
for (const [width, height] of [
  [1100, 700],
  [1280, 800],
  [1440, 900],
  [1920, 1080],
] as const) {
  test(`at ${width}x${height} panels fit the window and never draw over each other`, async () => {
    await win.setViewportSize({ width, height })
    await win.waitForTimeout(100)

    const report = await win.evaluate(() => {
      const r = (el: Element | null) => el?.getBoundingClientRect()
      const overlap = (a?: DOMRect, b?: DOMRect) =>
        !!a &&
        !!b &&
        a.left < b.right - 1 &&
        b.left < a.right - 1 &&
        a.top < b.bottom - 1 &&
        b.top < a.bottom - 1
      const panes = [...document.querySelectorAll('[data-pane]')]
      const pairs: string[] = []
      for (let i = 0; i < panes.length; i++)
        for (let j = i + 1; j < panes.length; j++)
          if (overlap(r(panes[i]!), r(panes[j]!)))
            pairs.push(`${panes[i]!.getAttribute('data-pane')} / ${panes[j]!.getAttribute('data-pane')}`)
      // Every pane clips or scrolls its own content, so nothing inside can spill over a neighbour.
      const spilling = panes
        .filter(
          (p) => getComputedStyle(p).overflowY === 'visible' || getComputedStyle(p).overflowX === 'visible',
        )
        .map((p) => p.getAttribute('data-pane'))
      // Hit tests: what the user sees at the inspector's title and at the AI input is really that thing.
      const inspectorTitle = document.querySelector('[data-testid="inspector"] > div')
      const t = r(inspectorTitle)
      const atTitle = t ? document.elementFromPoint(t.left + 8, t.top + t.height / 2) : null
      const input = document.querySelector<HTMLTextAreaElement>('[data-testid="ai-chat"] textarea')
      input?.scrollIntoView({ block: 'nearest' })
      const ir = r(input)
      const atInput = ir ? document.elementFromPoint(ir.left + 8, ir.top + ir.height / 2) : null
      return {
        pairs,
        spilling,
        titleOk: !!atTitle && !!document.querySelector('[data-testid="inspector"]')!.contains(atTitle),
        inputOk: !!atInput && !!input && (atInput === input || input.contains(atInput)),
        wide: document.documentElement.scrollWidth - window.innerWidth,
        tall: document.documentElement.scrollHeight - window.innerHeight,
      }
    })

    expect(report.pairs, 'panes that overlap').toEqual([])
    expect(report.spilling, 'panes whose content can spill out').toEqual([])
    expect(report.titleOk, 'inspector title is not covered').toBe(true)
    expect(report.inputOk, 'AI input is not covered').toBe(true)
    expect(report.wide, 'page wider than the window').toBeLessThanOrEqual(0)
    expect(report.tall, 'page taller than the window').toBeLessThanOrEqual(0)
    await win.screenshot({ path: `test-results/layout-${width}x${height}.png` })
  })
}

test('the sidebar divider resizes the AI editor and inspector', async () => {
  await win.setViewportSize({ width: 1280, height: 800 })
  const sep = win.getByRole('separator', { name: 'Resize panels' })
  await sep.dblclick() // back to the default split (the last split is remembered between runs)
  const before = await win
    .getByTestId('ai-chat')
    .evaluate((el) => el.parentElement!.getBoundingClientRect().height)
  const box = (await sep.boundingBox())!
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await win.mouse.down()
  await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 80, { steps: 5 })
  await win.mouse.up()
  const after = await win
    .getByTestId('ai-chat')
    .evaluate((el) => el.parentElement!.getBoundingClientRect().height)
  expect(after).toBeGreaterThan(before + 40)
})
