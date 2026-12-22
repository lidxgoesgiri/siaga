import { readFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { POINTERS, STUB_BASEMAP, stubBasemap } from './helpers.ts'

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
  const painted = (canvas: Locator, token: string) =>
    canvas.evaluate((node: HTMLCanvasElement, token) => {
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

  // By its region: the pattern behind the next section adds a canvas for a moment, to look for a GPU.
  const hero = page.getByRole('region', { name: 'The calls for help' }).locator('canvas')
  const word = page.getByTestId('footer-wordmark').locator('canvas')
  await page.locator('footer').scrollIntoViewIfNeeded()
  for (const name of ['Switch to light mode', 'Switch to dark mode', 'Switch to light mode']) {
    await page.getByRole('button', { name }).click()
    await expect.poll(() => painted(hero, '--emergency'), name).toBeGreaterThan(100)
    await expect.poll(() => painted(hero, '--ink-dim'), name).toBeGreaterThan(100)
    await expect.poll(() => painted(word, '--ink-dim'), name).toBeGreaterThan(100)
  }
})

/** The color that covers most of the map. */
async function mapColor(page: Page) {
  const picture = await page.getByRole('region', { name: 'Incident map' }).screenshot()
  return page.evaluate(async (png) => {
    const image = new Image()
    image.src = `data:image/png;base64,${png}`
    await image.decode()
    const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!
    context.drawImage(image, 0, 0)
    const { data } = context.getImageData(0, 0, image.width, image.height)
    const pixels = new Map<string, number>()
    for (let i = 0; i < data.length; i += 4) {
      const color = `rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})`
      pixels.set(color, (pixels.get(color) ?? 0) + 1)
    }
    return [...pixels].reduce((most, next) => (next[1] > most[1] ? next : most))[0]
  }, picture.toString('base64'))
}

test('the map loads the basemap of a new theme, or draws its own in the new colors', async ({ page }) => {
  let hostUp = true
  await page.route('https://tiles.openfreemap.org/**', (route) => (hostUp ? route.fallback() : route.abort()))
  await page.goto('/console?source=recorded')
  const markers = page.locator('.siaga-marker')
  await expect(markers.first()).toBeVisible()
  await page.getByRole('button', { name: 'Pause' }).click()
  const incidents = await markers.count()
  await expect.poll(() => mapColor(page)).toBe(STUB_BASEMAP.dark)

  await page.getByRole('button', { name: 'Switch to light mode' }).click()
  await expect.poll(() => mapColor(page)).toBe(STUB_BASEMAP.light)
  // The ring has no contrast on the water of the light map, so it stays on the control's own surface.
  const map = page.getByRole('region', { name: 'Incident map' })
  for (const control of [
    page.getByRole('button', { name: 'Fit to incidents' }),
    map.getByRole('button', { name: 'Zoom in' }),
    map.locator('.maplibregl-canvas'),
  ]) {
    await control.press('Shift')
    await expect(control).toHaveCSS('outline', '2px solid rgb(178, 118, 0)')
    await expect(control).toHaveCSS('outline-offset', /^-/)
    await expect(control).toHaveCSS('box-shadow', 'none')
  }
  await expect(map.locator('.maplibregl-ctrl-group')).toHaveCSS('box-shadow', 'none')

  // The host goes down: the old basemap is gone, so the coordinate grid takes its place.
  const outage = page.getByText('Basemap tiles unavailable.')
  await expect(outage).toHaveCount(0)
  hostUp = false
  await page.getByRole('button', { name: 'Switch to dark mode' }).click()
  await expect(outage).toBeVisible()
  await expect.poll(() => mapColor(page)).toBe(CANVAS.dark)
  await page.getByRole('button', { name: 'Switch to light mode' }).click()
  await expect.poll(() => mapColor(page)).toBe(CANVAS.light)
  expect(await markers.count()).toBe(incidents)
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
