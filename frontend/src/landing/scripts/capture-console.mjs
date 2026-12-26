#!/usr/bin/env node
/*
  Captures the console screenshot shown in the landing's console preview: the featured replay on
  a live server, 45 seconds in (or the given number), so the queue, the map and the guarantees
  are filled.

  Usage, in frontend/:
    node src/landing/scripts/capture-console.mjs [base-url] [seconds] [--decide=3] [--theme=light]

  The base URL is a build whose console reaches a server: the deployed site by default, or
  http://localhost:5173 with `make api` and `make web` running. Writes
  src/landing/assets/console-preview.webp (1440x900 at device scale factor 2); rebuild so the
  landing picks the image up. --decide=3 approves the agent's first three drafts first, so the
  picture shows them decided and the next one open. --theme=light writes
  console-preview-light.webp instead, which the landing does not show yet: ConsolePreview.tsx has
  the dark picture in both themes.
*/
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const require = createRequire(import.meta.url)
const { chromium } = require('@playwright/test')

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { theme: { type: 'string', default: 'dark' }, decide: { type: 'string', default: '0' } },
})
const base = (positionals[0] ?? 'https://siaga-three.vercel.app').replace(/\/+$/, '')
const seconds = Number(positionals[1] ?? 45)
const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.resolve(here, `../assets/console-preview${values.theme === 'light' ? '-light' : ''}.webp`)

// PW_CHROMIUM_PATH: a preinstalled Chromium when Playwright's own download is not there.
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: values.theme })
  await page.goto(`${base}/console`, { waitUntil: 'domcontentloaded' })
  // A sleeping server takes about a minute to wake; the boot screen then offers the replay.
  await page.getByRole('button', { name: 'Start replay' }).click({ timeout: 120_000 })
  await page.getByRole('list', { name: 'Dispatcher queue' }).getByRole('listitem').first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(seconds * 1000)
  for (let n = 0; n < Number(values.decide); n++) {
    await page.getByRole('button', { name: 'Approve', exact: true }).first().click()
  }
  // A decided draft folds away once it can no longer be undone.
  await page.getByRole('button', { name: 'Undo' }).first().waitFor({ state: 'detached', timeout: 30_000 })
  // The clicks scrolled the queue.
  await page.getByRole('region', { name: /^Drafts to decide/ }).evaluate((drafts) => {
    for (let node = drafts; node; node = node.parentElement) node.scrollTop = 0
  })
  await page.getByRole('button', { name: 'Fit to incidents' }).click()
  // The tiles of the fitted view.
  await page.waitForTimeout(3_000)
  await page.evaluate(() => document.fonts.ready)
  const png = await page.screenshot()

  // PNG to WebP in a blank page's canvas, so no image tool is needed.
  const blank = await browser.newPage()
  const webp = await blank.evaluate(async (base64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    canvas.getContext('2d').drawImage(image, 0, 0)
    return canvas.toDataURL('image/webp', 0.9).split(',')[1]
  }, png.toString('base64'))
  await mkdir(path.dirname(out), { recursive: true })
  await writeFile(out, Buffer.from(webp, 'base64'))
  console.log(`Wrote ${out}`)
} finally {
  await browser.close()
}
