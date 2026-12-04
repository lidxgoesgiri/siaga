#!/usr/bin/env node
/*
  Captures the console screenshot shown in the landing's console preview, from the same build.

  Usage, in frontend/:
    pnpm build && pnpm preview &          # serves dist/ on http://localhost:4173
    node src/landing/scripts/capture-console.mjs [base-url]

  Writes src/landing/assets/console-preview.png (1440x900 at device scale factor 2). Rebuild
  afterwards so the landing picks the image up.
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

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(`${base}/console`, { waitUntil: 'networkidle' })
  await page.evaluate(() => document.fonts.ready)
  await mkdir(path.dirname(out), { recursive: true })
  await page.screenshot({ path: out })
  console.log(`Wrote ${out}`)
} finally {
  await browser.close()
}
