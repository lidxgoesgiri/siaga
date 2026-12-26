import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import AxeBuilder from '@axe-core/playwright'
import { expect, type Locator, type Page, type TestInfo } from '@playwright/test'
import { decodeQR } from 'qr/decode.js'

const fixtures = fileURLToPath(new URL('../../contracts/fixtures/', import.meta.url))

export const fixtureText = (path: string) => readFileSync(`${fixtures}${path}`, 'utf8')
export const fixtureJson = <T>(path: string): T => JSON.parse(fixtureText(path)) as T

/** The one color of each theme's basemap in the tests, which cannot reach the real host. */
export const STUB_BASEMAP = { dark: 'rgb(20, 24, 29)', light: 'rgb(230, 232, 234)' }

/** Stubs the basemap host with styles that have no sources. Call before navigating. */
export async function stubBasemap(page: Page) {
  await page.route('https://tiles.openfreemap.org/**', (route) => {
    const color = STUB_BASEMAP[route.request().url().endsWith('/positron') ? 'light' : 'dark']
    const layers = [{ id: 'background', type: 'background', paint: { 'background-color': color } }]
    return route.fulfill({ json: { version: 8, sources: {}, layers } })
  })
}

/** On phones the console is tabbed; open a section's tab when the tabs are shown. */
export async function showSection(page: Page, name: 'Queue' | 'Map' | 'Controls') {
  const tab = page.getByRole('tab', { name: new RegExp(`^${name}`) })
  if (await tab.isVisible()) {
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
  }
}

type LiveRun = { id: string; report_key: string; team_keys: Record<'sar' | 'medical' | 'logistics', string> }
/** The run that a replay started with `openControls` is. */
export const liveRun = fixtureJson<{ examples: [LiveRun] }>('api/run.json').examples[0]

/** Starts a live replay, played by the fake stream, and opens a fold of its controls. */
export async function openControls(page: Page, testInfo: TestInfo, heading: string) {
  // A run id per test, so parallel projects do not share the fake stream's state. The run does not end:
  // some of its controls would go with it.
  const id = `endless-${testInfo.workerIndex}-${Date.now()}`
  const events = fixtureJson<{ examples: [unknown] }>('api/events.json').examples[0]
  await stubBasemap(page)
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok', version: 'test', commit: null } }))
  await page.route('**/v1/events', (route) => route.fulfill({ json: events }))
  await page.route('**/v1/runs', (route) => route.fulfill({ status: 201, json: { ...liveRun, id } }))
  await page.goto('/console')
  await page.getByRole('button', { name: 'Start replay' }).click()
  await expect(page.getByRole('banner').getByText('Live run')).toBeVisible()
  await showSection(page, 'Controls')
  await page.getByRole('heading', { name: heading }).click()
  // The stream drops once and comes back with all the rest, which moves the page and fades this label in.
  await expect(page.getByText('LLM down (simulated)')).toBeVisible({ timeout: 10_000 })
}

/** Reads a QR code off the screen, as a camera does. */
export async function scan(page: Page, code: Locator) {
  const png = (await code.screenshot()).toString('base64')
  const { width, height, data } = await page.evaluate(async (png) => {
    const image = new Image()
    image.src = `data:image/png;base64,${png}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d') as CanvasRenderingContext2D
    context.drawImage(image, 0, 0)
    return { width: image.width, height: image.height, data: [...context.getImageData(0, 0, image.width, image.height).data] }
  }, png)
  return decodeQR({ width, height, data: new Uint8Array(data) })
}

/** Pointers and the smallest control each may meet: DESIGN.md, "Touch Targets". */
export const POINTERS = [
  { pointer: 'a mouse', min: 36, use: { hasTouch: false, isMobile: false } },
  { pointer: 'a finger', min: 44, use: { hasTouch: true, isMobile: true } },
]

/** Controls on screen that are smaller than `min` px, and fields whose text is small enough for iOS to zoom in on. */
export async function undersized(page: Page, { min }: { min: number }) {
  return page
    .locator('main :is(a, button, select, textarea, input, summary, label:has([type="radio"], [type="checkbox"], [role="switch"]))')
    .evaluateAll(
      (nodes, min) =>
        nodes
          // Links and terms inside a sentence follow its line height.
          .filter((node) => node.checkVisibility() && getComputedStyle(node).display !== 'inline' && !node.closest('p'))
          // A radio button, a checkbox or a switch is pressed through its label.
          .filter((node) => !(node.matches('[type="radio"], [type="checkbox"], [role="switch"]') && node.closest('label')))
          .map((node) => {
            const { width, height } = node.getBoundingClientRect()
            const zooms = min === 44 && node.matches('select, textarea, input') && parseFloat(getComputedStyle(node).fontSize) < 16
            const name = `${node.localName} "${(node.getAttribute('aria-label') ?? node.textContent ?? '').trim().slice(0, 30)}"`
            return { name, small: Math.min(width, height) < min - 0.5, zooms, size: `${Math.round(width)}x${Math.round(height)}` }
          })
          .filter(({ small, zooms }) => small || zooms)
          .map(({ name, size, zooms }) => `${name} ${size}${zooms ? ', text under 16px' : ''}`),
      min,
    )
}

/** axe: no serious or critical violation (WCAG 2.x A and AA), and readable colors in the other theme too. */
export async function expectNoSeriousA11yIssues(page: Page, label: string) {
  // Judge the resting state: a marker mid-entry is scaled to 60% and would fail target-size.
  // An animation that follows the scroll position always counts as running, so only time counts here.
  await page.waitForFunction(
    () => document.getAnimations().every((a) => a.playState !== 'running' || a.timeline !== document.timeline),
    null,
    { timeout: 5_000 },
  )
  // MapLibre's canvas is decorative for screen readers: the incident list carries the content.
  const axe = () => new AxeBuilder({ page }).exclude('.maplibregl-canvas')
  const expectNone = async (run: AxeBuilder, where: string) => {
    const { violations } = await run.analyze()
    const serious = violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    const summary = serious.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
    expect(summary, `axe on ${where}`).toEqual([])
  }
  await expectNone(axe().withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']), label)

  // Colors do not depend on the motion setting, so one of each pair of projects looks at the other theme.
  if (!(await page.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches))) return
  // The class and not the button: a press would close what is open.
  const switchTheme = () =>
    page.evaluate(() => {
      document.documentElement.classList.add('theme-switching')
      document.documentElement.classList.toggle('dark')
    })
  await switchTheme()
  await expectNone(axe().withRules('color-contrast'), `${label}, in the other theme`)
  await switchTheme()
  await page.evaluate(() => document.documentElement.classList.remove('theme-switching'))
}
