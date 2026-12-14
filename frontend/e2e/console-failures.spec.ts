import { expect, test, type Page } from '@playwright/test'
import { FAKE_STREAM_PORT, FIRST_PART } from './fake-stream-server'
import { expectNoSeriousA11yIssues, fixtureJson, fixtureText, showSection, stubBasemap } from './helpers'

type Examples<T> = { examples: T[] }
const mockRun = fixtureText('sse/mock-run.ndjson')
const eventList = fixtureJson<Examples<unknown>>('api/events.json').examples[0]
const run = fixtureJson<Examples<{ id: string }>>('api/run.json').examples[0]!
const tooManyRuns = fixtureJson<Examples<{ code: string }>>('api/error.json').examples.find((e) => e.code === 'too_many_runs')

async function serverUp(page: Page) {
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok', version: 'test', commit: null } }))
  await page.route('**/v1/events', (route) => route.fulfill({ json: eventList }))
}

test.beforeEach(async ({ page }) => {
  await stubBasemap(page)
})

test('offers a recorded run while the server wakes, and plays it with actions off', async ({ page }) => {
  await page.route('**/healthz', (route) => route.abort('connectionrefused'))
  await page.route('**/data/recorded-run.ndjson', (route) =>
    route.fulfill({ body: mockRun, contentType: 'application/x-ndjson' }),
  )
  await page.goto('/console')
  await expect(page.getByRole('heading', { name: 'Waking the demo server' })).toBeVisible()
  await expectNoSeriousA11yIssues(page, 'waking')
  await page.getByRole('button', { name: 'Watch a recorded run' }).click()

  await expect(page.getByRole('banner').getByText('Recorded run')).toBeVisible()
  await showSection(page, 'Queue')
  const above = page.getByRole('list', { name: 'Above the line' })
  await expect(above.getByRole('listitem').first()).toBeVisible()
  await expect(above.getByText('fallback: recorded run').first()).toBeVisible()
  await expect(above.getByRole('button', { name: 'Acknowledge' }).first()).toHaveAttribute('aria-disabled', 'true')
  await expect(above.getByText('Actions are off while a recorded run plays.').first()).toBeVisible()

  await showSection(page, 'Controls')
  await expect(page.getByRole('radiogroup', { name: 'Missed-urgent limit α' })).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByText('The dial is off while a recorded run plays.')).toBeVisible()
  await expectNoSeriousA11yIssues(page, 'recorded run')
})

test('says at once when the live server answers 503, and leads to the recorded run', async ({ page }) => {
  // A host suspended by its owner answers every request 503.
  await page.route('**/healthz', (route) =>
    route.fulfill({ status: 503, headers: { 'x-render-routing': 'suspend-by-user' }, body: '' }),
  )
  await page.route('**/data/recorded-run.ndjson', (route) =>
    route.fulfill({ body: mockRun, contentType: 'application/x-ndjson' }),
  )
  await page.goto('/console')
  await expect(page.getByRole('heading', { name: 'The live server is unavailable right now' })).toBeVisible()
  await expectNoSeriousA11yIssues(page, 'unavailable')
  await page.getByRole('button', { name: 'Watch a recorded run' }).click()
  await expect(page.getByRole('banner').getByText('Recorded run')).toBeVisible()
})

test('says when no recorded run is published', async ({ page }) => {
  await page.route('**/data/recorded-run.ndjson', (route) => route.fulfill({ status: 404, body: 'not found' }))
  await page.goto('/console?source=recorded')
  await expect(page.getByRole('heading', { name: 'No recorded run' })).toBeVisible()
})

test('counts down when all run slots are busy', async ({ page }) => {
  await serverUp(page)
  await page.route('**/v1/runs', (route) =>
    route.fulfill({ status: 429, headers: { 'Retry-After': '30' }, json: tooManyRuns }),
  )
  await page.goto('/console?event=synthetic_hurricane_2017')
  await page.getByRole('button', { name: 'Start replay' }).click()
  await expect(page.getByRole('heading', { name: 'All five replay slots are in use' })).toBeVisible()
  await expect(page.getByRole('timer')).toContainText(/\b(29|30) s/)
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByRole('button', { name: 'Watch a recorded run' })).toBeVisible()
  await expectNoSeriousA11yIssues(page, 'busy')
})

test('shows "Reconnecting" when the stream drops and resumes with Last-Event-ID', async ({ page, request }, testInfo) => {
  await serverUp(page)
  // A run id per project, so parallel projects do not share the fake stream's state.
  const runId = `01a2456e-824e-7000-8000-${String(testInfo.workerIndex).padStart(4, '0')}${Date.now().toString(16).slice(-8)}`
  await page.route('**/v1/runs', (route) => route.fulfill({ status: 201, json: { ...run, id: runId } }))
  const actionHeaders: (string | undefined)[] = []
  await page.route('**/v1/messages/*/actions', async (route) => {
    actionHeaders.push(route.request().headers()['idempotency-key'])
    await route.fulfill({ status: 201, json: {} })
  })

  await page.goto('/console')
  await page.getByRole('button', { name: 'Start replay' }).click()
  await expect(page.getByRole('banner').getByText('Live run')).toBeVisible()
  const banner = page.getByRole('status').filter({ hasText: 'Reconnecting' })
  await expect(banner).toBeVisible()
  await expect(banner).toHaveCount(0, { timeout: 10_000 })

  const resumed = await request.get(`http://127.0.0.1:${FAKE_STREAM_PORT}/__resumed/${runId}`)
  expect((await resumed.json()).last_event_id).toBe(String(FIRST_PART))
  // The resumed part plays the run to its end.
  await showSection(page, 'Controls')
  await expect(page.getByRole('button', { name: 'New replay' })).toBeVisible({ timeout: 10_000 })

  await showSection(page, 'Queue')
  const above = page.getByRole('list', { name: 'Above the line' })
  const card = above.locator('article').filter({ hasText: 'Urgent' }).first()
  await card.getByRole('button', { name: 'Acknowledge' }).click()
  await expect.poll(() => actionHeaders.length).toBe(1)
  expect(actionHeaders[0]).toMatch(/^[0-9a-f-]{36}$/)
})
