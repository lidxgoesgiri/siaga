#!/usr/bin/env node
/*
  Captures the console screenshot shown in the landing's console preview, from the same build,
  while it plays the committed recorded run.

  Usage, in frontend/:
    pnpm build && pnpm preview &          # serves dist/ on http://localhost:4173
    node src/landing/scripts/capture-console.mjs [base-url]

  Writes src/landing/assets/console-preview.png (1440x900 at device scale factor 2). Convert it to
  console-preview.webp and delete the PNG (the landing takes either; the UI spec asks for WebP or
  AVIF), then rebuild so the landing picks the image up.
*/
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const base = (process.argv[2] ?? 'http://localhost:4173').replace(/\/+$/, '')
const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.resolve(here, '../assets/console-preview.png')

// PW_CHROMIUM_PATH: a preinstalled Chromium when Playwright's own download is not there.
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH })
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  // The real recorded run (frontend/public/data/recorded-run.ndjson), a minute in, so the queue,
  // map and guarantees are filled. Its cards say "fallback: recorded run", as the spec asks.
  await page.goto(`${base}/console?source=recorded`, { waitUntil: 'networkidle' })
  await page.getByRole('list', { name: 'Above the line' }).getByRole('listitem').first().waitFor({ timeout: 60_000 })
  await page.waitForTimeout(60_000)
  await page.evaluate(() => document.fonts.ready)
  await mkdir(path.dirname(out), { recursive: true })
  await page.screenshot({ path: out })
  console.log(`Wrote ${out}`)
} finally {
  await browser.close()
}
