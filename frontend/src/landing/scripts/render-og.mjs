// Renders src/landing/og/og.html to og-image.png (1200x630) with the preinstalled Playwright Chromium.
// Run from frontend/: node src/landing/scripts/render-og.mjs
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { chromium } = require('@playwright/test')
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'og')

const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH })
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
await page.goto(`file://${path.join(dir, 'og.html')}`)
await page.evaluate(() => document.fonts.ready)
await page.screenshot({ path: path.join(dir, 'og-image.png') })
await browser.close()
