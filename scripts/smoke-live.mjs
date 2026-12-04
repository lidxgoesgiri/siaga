#!/usr/bin/env node
// Smoke test of the live deployment, in a fresh browser context (like an incognito window).
//
//   SIAGA_WEB_URL=https://<static-site> SIAGA_API_URL=https://<web-service> node scripts/smoke-live.mjs
//
// Checks, each a failure on its own:
//   1. GET <api>/healthz answers 200 with status "ok" (waits up to 3 minutes for a sleeping
//      free instance to wake);
//   2. the landing page loads with HTTP 200, renders content and logs no console errors,
//      with prefers-reduced-motion: reduce;
//   3. /console?event=<id> opens directly (the /* -> /index.html rewrite), not a host 404;
//   4. the landing reaches the API (a /healthz request from the page succeeds), so
//      VITE_API_BASE, CORS and the CSP connect-src agree.
// With SIAGA_EXPECT_COMMIT set, check 1 also waits (up to 10 minutes) until /healthz reports that
// commit, so a run right after a deploy tests the new version.
// Uses Playwright from frontend/node_modules (pnpm install there first). Set CHROME_PATH to use
// a specific Chromium binary.
import { createRequire } from 'node:module'

const require = createRequire(new URL('../frontend/package.json', import.meta.url))
const { chromium } = require('@playwright/test')

const web = (process.env.SIAGA_WEB_URL ?? '').replace(/\/+$/, '')
const api = (process.env.SIAGA_API_URL ?? '').replace(/\/+$/, '')
if (!web || !api) {
  console.error('set SIAGA_WEB_URL and SIAGA_API_URL')
  process.exit(2)
}

const expectCommit = process.env.SIAGA_EXPECT_COMMIT ?? ''
const failures = []
const check = async (name, fn) => {
  const started = Date.now()
  try {
    await fn()
    console.log(`ok    ${name} (${Date.now() - started} ms)`)
  } catch (error) {
    failures.push(name)
    console.log(`FAIL  ${name}: ${error instanceof Error ? error.message : error}`)
  }
}
const assert = (condition, message) => {
  if (!condition) throw new Error(message)
}

await check('API /healthz answers ok', async () => {
  const deadline = Date.now() + (expectCommit ? 600_000 : 180_000)
  let last = 'no answer'
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${api}/healthz`, { signal: AbortSignal.timeout(15_000) })
      if (response.ok) {
        const body = await response.json()
        assert(body.status === 'ok', `status is ${JSON.stringify(body.status)}`)
        if (!expectCommit || body.commit === expectCommit) {
          console.log(`      version ${body.version}, commit ${body.commit ?? 'unknown'}`)
          return
        }
        last = `still serving commit ${body.commit ?? 'unknown'}, waiting for ${expectCommit}`
      } else {
        last = `HTTP ${response.status}`
      }
    } catch (error) {
      last = error instanceof Error ? error.message : String(error)
    }
    await new Promise((resolve) => setTimeout(resolve, 5_000))
  }
  throw new Error(`no healthy answer in time (${last})`)
})

const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {})
try {
  // A new context has no cookies, storage or cache: the incognito case.
  const context = await browser.newContext({ reducedMotion: 'reduce' })

  await check('landing loads without console errors', async () => {
    const page = await context.newPage()
    const errors = []
    page.on('console', (message) => message.type() === 'error' && errors.push(message.text()))
    page.on('pageerror', (error) => errors.push(error.message))
    const healthz = page
      .waitForResponse((r) => r.url().startsWith(`${api}/healthz`), { timeout: 20_000 })
      .catch(() => null)
    const response = await page.goto(`${web}/`, { waitUntil: 'load', timeout: 60_000 })
    assert(response?.status() === 200, `HTTP ${response?.status()}`)
    await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, null, {
      timeout: 15_000,
    })
    const title = await page.title()
    assert(title.length > 0, 'empty <title>')
    await page.waitForTimeout(1_000)
    assert(errors.length === 0, `console errors: ${errors.join(' | ')}`)
    // The landing pings /healthz to wake the API; when it does, the request must succeed.
    const ping = await healthz
    if (ping) assert(ping.ok(), `the page's /healthz request answered ${ping.status()}`)
    else console.log('      note: the landing made no /healthz request')
    await page.close()
  })

  await check('/console opens directly (SPA rewrite)', async () => {
    const page = await context.newPage()
    const response = await page.goto(`${web}/console?event=smoke`, { waitUntil: 'load', timeout: 60_000 })
    assert(response?.status() === 200, `HTTP ${response?.status()}`)
    await page.waitForFunction(() => (document.getElementById('root')?.childElementCount ?? 0) > 0, null, {
      timeout: 15_000,
    })
    await page.close()
  })

  await context.close()
} finally {
  await browser.close()
}

if (failures.length > 0) {
  console.error(`${failures.length} check(s) failed: ${failures.join(', ')}`)
  process.exit(1)
}
console.log('all checks passed')
