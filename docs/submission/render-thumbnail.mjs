// Renders docs/submission/thumbnail.png (1800x1200) from thumbnail.html with Playwright.
// Run from the repo root after `pnpm install` in frontend/ (fonts come from its node_modules):
//   node docs/submission/render-thumbnail.mjs
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
const require = createRequire(join(root, 'frontend', 'package.json'))
let chromium
try { ({ chromium } = require('playwright')) } catch { ({ chromium } = await import('playwright')) }

const sample = JSON.parse(readFileSync(join(root, 'frontend/public/data/hero-sample.json'), 'utf8'))
const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {})
const page = await browser.newPage({ viewport: { width: 1800, height: 1200 }, deviceScaleFactor: 1 })
await page.goto(pathToFileURL(join(here, 'thumbnail.html')).href)
await page.evaluate(async (msgs) => { await document.fonts.ready; window.draw(msgs) }, sample.messages)
await page.waitForFunction(() => [...document.images].every((i) => i.complete && i.naturalWidth > 0))
await page.locator('#frame').screenshot({ path: join(here, 'thumbnail.png') })
await browser.close()
console.log('wrote docs/submission/thumbnail.png')
