import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { POINTERS, stubBasemap } from './helpers.ts'

/*
  The light and the dark theme. Every other file runs in the dark one (playwright.config.ts), and
  one project is enough here: nothing below depends on its width or its motion setting.
*/
test.beforeEach(async ({ page }) => {
  test.skip(test.info().project.name !== '1440px', 'the same in every project')
  await stubBasemap(page)
})

const CANVAS = { dark: 'rgb(11, 13, 16)', light: 'rgb(244, 246, 248)' }
const canvas = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor)

test('the page follows the system until a theme is picked, and keeps the pick', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  expect(await canvas(page)).toBe(CANVAS.light)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect.poll(() => canvas(page)).toBe(CANVAS.dark)

  await page.getByRole('button', { name: 'Switch to light mode' }).click()
  expect(await canvas(page)).toBe(CANVAS.light)
  await page.reload()
  expect(await canvas(page)).toBe(CANVAS.light)
  await page.goto('/console')
  expect(await canvas(page)).toBe(CANVAS.light)
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  expect(await canvas(page)).toBe(CANVAS.dark)
})

test('the drawings take the colors of a new theme', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  /** Pixels of a canvas that have the color a token has now. */
  const painted = (canvas: string, token: string) =>
    page.locator(canvas).evaluate((node: HTMLCanvasElement, token) => {
      const hex = getComputedStyle(document.documentElement).getPropertyValue(token).trim()
      const wanted = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
      const { data } = node.getContext('2d')!.getImageData(0, 0, node.width, node.height)
      let count = 0
      for (let i = 0; i < data.length; i += 4) {
        // The word in the footer is a little see-through, which rounds its color.
        if (data[i + 3] > 150 && wanted.every((value, channel) => Math.abs(data[i + channel] - value) <= 2)) count++
      }
      return count
    }, token)

  const word = '[data-testid="footer-wordmark"] canvas'
  await page.locator('footer').scrollIntoViewIfNeeded()
  for (const name of ['Switch to light mode', 'Switch to dark mode', 'Switch to light mode']) {
    await page.getByRole('button', { name }).click()
    await expect.poll(() => painted('main canvas', '--emergency'), name).toBeGreaterThan(100)
    await expect.poll(() => painted('main canvas', '--ink-dim'), name).toBeGreaterThan(100)
    await expect.poll(() => painted(word, '--ink-dim'), name).toBeGreaterThan(100)
  }
})

test('the theme is there before the app is, under the headers of the live site', async ({ page }) => {
  const { headers } = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')) as {
    headers: { headers: { key: string; value: string }[] }[]
  }
  const policy = headers.flatMap((rule) => rule.headers).find(({ key }) => key === 'Content-Security-Policy')!.value
  await page.route('/', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy } })
  })
  // Without its code the app cannot set the theme, so what shows is the work of the script in index.html.
  await page.route('**/assets/*.js', (route) => route.abort())

  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme })
    await page.goto('/')
    expect(await canvas(page), `system ${theme}`).toBe(CANVAS[theme])
  }
  await page.evaluate(() => localStorage.setItem('siaga:theme', 'light'))
  await page.reload()
  expect(await canvas(page), 'system dark, light saved').toBe(CANVAS.light)
  await expect(page.locator('#root')).toBeEmpty()
})

for (const { pointer, use } of POINTERS) {
  test.describe(`with ${pointer}`, () => {
    test.use({ ...use, viewport: { width: 320, height: 700 } })

    for (const path of ['/', '/console', '/console?source=recorded']) {
      test(`every control in the header of ${path} is inside a 320px screen`, async ({ page }) => {
        await page.goto(path)
        await expect(page.getByRole('button', { name: path.includes('recorded') ? 'Help and shortcuts' : /^Switch to/ })).toBeVisible()
        const controls = page.getByRole('banner').locator('a, button').filter({ visible: true })
        const boxes = await controls.evaluateAll((nodes) =>
          nodes.map((node) => {
            const { left, right } = node.getBoundingClientRect()
            return { name: node.getAttribute('aria-label') ?? node.textContent, left, right }
          }),
        )
        // The header is fixed, so what sticks out of the screen cannot be scrolled to.
        expect(boxes.filter(({ left, right, name }) => (left < 0 || right > 320) && !name?.startsWith('Skip to'))).toEqual([])
      })
    }
  })
}
