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

test('offers a recorded run while the server wakes, whose cards can be acted on', async ({ page }) => {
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
  const above = page.getByRole('list', { name: 'Dispatcher queue' })
  await expect(above.getByRole('listitem').first()).toBeVisible()
  await expect(above.getByText('Data origin: recorded run').first()).toBeVisible()
  await expect(above.getByRole('button', { name: 'Receipt' }).first()).toBeVisible()
  await expect(page.getByText('A recorded run: what you decide stays on this screen.')).toBeVisible()
  await above.getByRole('button', { name: 'Acknowledge' }).first().click()
  await expect(above.getByText(/^Acknowledged/)).toBeVisible()

  await showSection(page, 'Controls')
  await expect(page.getByRole('radiogroup', { name: 'Missed-urgent limit α' })).toHaveAttribute('aria-disabled', 'true')
  await expect(page.getByText('The dial is off while a recorded run plays.')).toBeVisible()
  // Held still: a card that is fading in has no contrast to judge.
  await page.getByRole('button', { name: 'Pause' }).click()
  await expectNoSeriousA11yIssues(page, 'recorded run')
})

test('leads through a recorded run in five steps, up to a decision of the viewer', async ({ page }) => {
  await page.route('**/data/recorded-run.ndjson', (route) =>
    route.fulfill({ body: mockRun, contentType: 'application/x-ndjson' }),
  )
  await page.goto('/console?source=recorded')
  const tour = page.getByRole('region', { name: 'Guided tour' })
  const next = tour.getByRole('button', { name: 'Next' })
  await expect(tour.getByRole('heading', { name: 'Posts arrive, the urgent ones rise' })).toBeVisible()
  await expect(page.getByRole('list', { name: 'Dispatcher queue' })).toBeInViewport()

  await next.click()
  await expect(tour.getByRole('heading', { name: 'You set how many may be missed' })).toBeVisible()
  await expect(page.getByRole('radiogroup', { name: 'Missed-urgent limit α' })).toBeInViewport()

  // The recording has not come that far: the step brings its draft.
  await next.click()
  const drafts = page.getByRole('region', { name: /^Drafts to decide/ })
  await expect(drafts.getByRole('list', { name: 'Steps' })).toHaveCount(1)
  await expect(drafts.getByRole('article').first()).toBeInViewport()
  await next.click()
  await expect(tour).toContainText('“Sent back: The number 2 is in no cited report.”')
  await expect(drafts.getByText('Sent back: The number 2 is in no cited report.')).toBeInViewport()

  await next.click()
  await expect(tour.getByRole('heading', { name: 'A person decides' })).toBeVisible()
  const tops = await tour.getByRole('button').evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().top))
  expect(new Set(tops).size, 'the buttons stand in one row').toBe(1)
  const approve = drafts.getByRole('button', { name: 'Approve', exact: true }).first()
  await expect(approve).toBeInViewport()
  await expectNoSeriousA11yIssues(page, 'guided tour')
  await approve.click()
  await expect(drafts.getByText(/^Approved/)).toBeInViewport()

  await tour.getByRole('button', { name: 'Try the live server' }).click()
  await expect(tour).toHaveCount(0)
  await expect(page).toHaveURL(/\/console$/)
})

test('takes the agents off duty when three of their drafts in a row need a correction', async ({ page }) => {
  // Each draft three times, so that the first moment of the recording with drafts brings enough of them.
  const lines = mockRun.split('\n').flatMap((line) => {
    if (!line.includes('"event":"draft.updated"') || !line.includes('"status":"ready"')) return [line]
    const { data } = JSON.parse(line) as { data: { id: string } }
    return [line, ...['a', 'b'].map((start) => line.replace(data.id, start + data.id.slice(1)))]
  })
  // The first line is the header; the events after it are numbered in order.
  const body = lines.map((line, number) => line.replace(/^\{"id":\d+/, `{"id":${number}`)).join('\n')
  await page.route('**/data/recorded-run.ndjson', (route) => route.fulfill({ body, contentType: 'application/x-ndjson' }))
  await page.goto('/console?source=recorded')
  // The third step of the tour brings the drafts.
  const tour = page.getByRole('region', { name: 'Guided tour' })
  for (let step = 1; step < 3; step++) await tour.getByRole('button', { name: 'Next' }).click()
  await tour.getByRole('button', { name: 'End tour' }).click()
  const drafts = page.getByRole('region', { name: /^Drafts to decide/ })
  await expect(drafts).toContainText('The agents’ record: none of their drafts decided yet.')
  for (let n = 1; n <= 3; n++) {
    await drafts.getByRole('button', { name: 'Dismiss', exact: true }).first().click()
    await expect(drafts.getByRole('button', { name: /^Undo/ })).toHaveCount(n)
  }
  await expect(drafts.getByRole('status')).toContainText('The agents are off duty. People corrected 3 of their 3 drafts', {
    timeout: 10_000,
  })
  await expectNoSeriousA11yIssues(page, 'off duty')
  await drafts.getByRole('button', { name: 'Call the agents back' }).click()
  await expect(drafts).toContainText('The agents’ record: none of their drafts decided yet.')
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

test('leaves the recorded run for the live server instead of playing it again', async ({ page }) => {
  await page.route('**/healthz', (route) => route.fulfill({ status: 503, body: '' }))
  await page.route('**/data/recorded-run.ndjson', (route) =>
    route.fulfill({ body: mockRun, contentType: 'application/x-ndjson' }),
  )
  await page.goto('/console?source=recorded')
  await expect(page.getByRole('banner').getByText('Recorded run')).toBeVisible()
  await showSection(page, 'Controls')
  await page.getByRole('button', { name: 'Stop' }).click()
  await page.getByRole('button', { name: 'New replay' }).click()
  await expect(page.getByRole('heading', { name: 'The live server is unavailable right now' })).toBeVisible()
  await expect(page).toHaveURL(/\/console$/)
})

test('keeps the map usable without basemap tiles and loads them again on request', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  let hostUp = false
  await page.route('https://tiles.openfreemap.org/**', (route) => (hostUp ? route.fallback() : route.abort()))
  await page.route('**/data/recorded-run.ndjson', (route) =>
    route.fulfill({ body: mockRun, contentType: 'application/x-ndjson' }),
  )
  await page.goto('/console?source=recorded')
  await expect(page.getByRole('banner').getByText('Recorded run')).toBeVisible()
  await showSection(page, 'Map')
  const outage = page.getByRole('status').filter({ hasText: 'Basemap tiles unavailable' })
  await expect(outage).toBeVisible()
  const incidents = page.getByRole('list', { name: 'Incident list' }).getByRole('listitem')
  await expect(incidents.first()).toContainText(/-?\d+\.\d{2}, -?\d+\.\d{2}/, { timeout: 15_000 })
  await expect(page.locator('.siaga-marker').first()).toBeVisible()
  await showSection(page, 'Controls')
  await page.getByRole('button', { name: 'Pause' }).click()
  await showSection(page, 'Map')
  await expectNoSeriousA11yIssues(page, 'map without tiles')

  hostUp = true
  await page.getByRole('button', { name: 'Retry tiles' }).click()
  await expect(outage).toHaveCount(0)
  await expect(page.getByText('Loading map tiles…')).toHaveCount(0)
  await expect(page.locator('.siaga-marker').first()).toBeVisible()
  expect(errors).toEqual([])
})

test('stops waiting for a tile host that never answers', async ({ page }) => {
  await page.clock.install()
  // An overloaded host takes the request and says nothing, so there is no error to act on.
  await page.route('https://tiles.openfreemap.org/**', () => {})
  await page.route('**/data/recorded-run.ndjson', (route) =>
    route.fulfill({ body: mockRun, contentType: 'application/x-ndjson' }),
  )
  await page.goto('/console?source=recorded')
  await expect(page.getByRole('banner').getByText('Recorded run')).toBeVisible()
  await showSection(page, 'Map')
  const loading = page.getByText('Loading map tiles…')
  await expect(loading).toBeVisible()

  // A page in the background asks for no tiles, so the time there says nothing about the host.
  const inBackground = (hidden: boolean) =>
    page.evaluate((value) => Object.defineProperty(document, 'hidden', { value, configurable: true }), hidden)
  await inBackground(true)
  await page.clock.runFor(20_000)
  await expect(loading).toBeVisible()

  await inBackground(false)
  await page.clock.runFor(20_000)
  await expect(page.getByRole('status').filter({ hasText: 'Basemap tiles unavailable' })).toBeVisible()
  await page.getByRole('button', { name: 'Retry tiles' }).click()
  await expect(loading).toBeVisible()
  await page.clock.runFor(20_000)
  await expect(page.getByRole('button', { name: 'Retry tiles' })).toBeVisible()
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
  await expect(page.getByRole('heading', { name: 'No replay slot is free' })).toBeVisible()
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
  const above = page.getByRole('list', { name: 'Dispatcher queue' })
  const card = above.locator('article').filter({ hasText: 'Urgent' }).first()
  await card.getByRole('button', { name: 'Acknowledge' }).click()
  // The action waits 5 s for an undo before it is sent.
  await expect.poll(() => actionHeaders.length, { timeout: 10_000 }).toBe(1)
  expect(actionHeaders[0]).toMatch(/^[0-9a-f-]{36}$/)
})

test('lets go of the stream of a run that is over', async ({ page, request }, testInfo) => {
  await serverUp(page)
  const runId = `over-${testInfo.workerIndex}-${Date.now()}`
  await page.route('**/v1/runs', (route) => route.fulfill({ status: 201, json: { ...run, id: runId } }))
  await page.goto('/console')
  await page.getByRole('button', { name: 'Start replay' }).click()
  await expect(page.getByRole('banner').getByText('Live run')).toBeVisible()
  await showSection(page, 'Controls')
  await expect(page.getByRole('button', { name: 'New replay' })).toBeVisible({ timeout: 10_000 })
  const connections = async () => {
    const seen = await request.get(`http://127.0.0.1:${FAKE_STREAM_PORT}/__resumed/${runId}`)
    return ((await seen.json()) as { connections: number }).connections
  }
  // The first part, the rest of it, and the answer that there is no more.
  await expect.poll(connections, { timeout: 10_000 }).toBe(3)
  // Longer than the browser or the console wait before they try again.
  await page.waitForTimeout(4_000)
  expect(await connections()).toBe(3)
  await expect(page.getByRole('status').filter({ hasText: 'Reconnecting' })).toHaveCount(0)
})
