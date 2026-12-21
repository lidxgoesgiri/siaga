import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import AxeBuilder from '@axe-core/playwright'
import { expect, type Page } from '@playwright/test'

const fixtures = fileURLToPath(new URL('../../contracts/fixtures/', import.meta.url))

export const fixtureText = (path: string) => readFileSync(`${fixtures}${path}`, 'utf8')
export const fixtureJson = <T>(path: string): T => JSON.parse(fixtureText(path)) as T

/** A style with no sources: the basemap hosts are not reachable from tests. */
const STUB_STYLE = {
  version: 8,
  sources: {},
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#14181d' } }],
}

/** Stubs the basemap host. Call before navigating. */
export async function stubBasemap(page: Page) {
  await page.route('https://tiles.openfreemap.org/**', (route) => route.fulfill({ json: STUB_STYLE }))
}

/** On phones the console is tabbed; open a section's tab when the tabs are shown. */
export async function showSection(page: Page, name: 'Queue' | 'Map' | 'Controls') {
  const tab = page.getByRole('tab', { name: new RegExp(`^${name}`) })
  if (await tab.isVisible()) {
    await tab.click()
    await expect(tab).toHaveAttribute('aria-selected', 'true')
  }
}

/** axe: no serious or critical violation (WCAG 2.x A and AA). */
export async function expectNoSeriousA11yIssues(page: Page, label: string) {
  // Judge the resting state: a marker mid-entry is scaled to 60% and would fail target-size.
  // An animation that follows the scroll position always counts as running, so only time counts here.
  await page.waitForFunction(
    () => document.getAnimations().every((a) => a.playState !== 'running' || a.timeline !== document.timeline),
    null,
    { timeout: 5_000 },
  )
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    // MapLibre's canvas is decorative for screen readers: the incident list carries the content.
    .exclude('.maplibregl-canvas')
    .analyze()
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  const summary = serious.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)
  expect(summary, `axe on ${label}`).toEqual([])
}
