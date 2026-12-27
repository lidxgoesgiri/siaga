import { readFileSync } from 'node:fs'
import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { expectNoSeriousA11yIssues, fixtureJson, fixtureText, POINTERS, showSection, stubBasemap, undersized } from './helpers'

type Examples<T> = { examples: T[] }
const eventList = fixtureJson<Examples<unknown>>('api/events.json').examples[0]
const run = fixtureJson<Examples<{ id: string }>>('api/run.json').examples[0]!
const belowLine = { ...fixtureJson<Examples<{ items: unknown[] }>>('api/summary.json').examples[0]!, next_cursor: null }
const mockRun = fixtureText('sse/mock-run.ndjson')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line) as { event: string; data: { id: string; cards: { id: string }[] } })
const decided = mockRun.filter(({ event }) => event === 'message.decided').map(({ data }) => data.id)
const sorted = decided.length
const queued = mockRun.findLast(({ event }) => event === 'queue.snapshot')!.data.cards.map((card) => card.id)
/** The ids a list gets: its first message ends in the queue of the mock run, the others below the line. */
const listIds = [queued[0], ...decided.filter((id) => !queued.includes(id))]

/**
 * A server that takes any list; the fake stream then plays the mock run as if it were that list.
 * With `signIn` it is a desk's own server, which tells who signed in about the open runs.
 */
async function serverUp(page: Page, testInfo: TestInfo, { signIn = false } = {}) {
  const sent: { runs: unknown[]; lists: unknown[] } = { runs: [], lists: [] }
  // A run id per test, so parallel projects do not share the fake stream's state.
  const id = `01a2456e-824e-7000-9000-${String(testInfo.workerIndex).padStart(4, '0')}${Date.now().toString(16).slice(-8)}`
  await page.route('**/healthz', (route) => route.fulfill({ json: { status: 'ok', version: 'test', commit: null } }))
  await page.route('**/v1/events', (route) => route.fulfill({ json: eventList }))
  const own = { ...run, id, event: 'own_messages', event_name: 'Your messages' }
  await page.route('**/v1/runs', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { runs: signIn ? [own] : [] } })
    sent.runs.push(route.request().postDataJSON())
    return route.fulfill({ status: 201, json: own })
  })
  await page.route(`**/v1/runs/${id}`, (route) => route.fulfill({ json: own }))
  await page.route('**/v1/runs/*/import', (route) => {
    const list = route.request().postDataJSON() as { messages: string[] }
    sent.lists.push(list)
    const ids = list.messages.map((_, i) => listIds[i])
    return route.fulfill({ status: 202, json: { accepted: ids.length, duplicates: 0, ids } })
  })
  await page.route('**/v1/runs/*/summary**', (route) => route.fulfill({ json: belowLine }))
  await page.route('**/v1/runs/*/audit', (route) =>
    route.fulfill({ body: fixtureText('api/run-audit.txt'), contentType: 'text/plain; charset=utf-8' }),
  )
  return sent
}

/** Waits for the whole mock run, then draws: a message sorted after the draw would ask for a new one. */
async function drawMessage(page: Page) {
  await expect(page.getByText(`${sorted} of ${sorted} sorted`)).toBeVisible({ timeout: 10_000 })
  await page.getByRole('button', { name: 'Draw a message' }).click()
  await expect(page.getByTestId('spot-message')).toBeVisible()
}

test.beforeEach(async ({ page }) => {
  await stubBasemap(page)
})

test("sorts a visitor's own list and gives the result back as a file", async ({ page }, testInfo) => {
  const sent = await serverUp(page, testInfo)
  await page.goto('/console')
  await page.getByRole('link', { name: 'Sort your own messages' }).click()
  await expect(page.getByRole('heading', { name: 'Sort your own messages' })).toBeVisible()

  await page.locator('input[type="file"]').setInputFiles({
    name: 'reports.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('id,text\n1,"Trapped on the roof, 4 people"\n2,The road is open\n'),
  })
  await expect(page.getByLabel('Messages, one a line')).toHaveValue('Trapped on the roof, 4 people\nThe road is open')
  await page.getByLabel(/^Country/).selectOption({ label: 'Philippines' })
  await expectNoSeriousA11yIssues(page, 'the form for own messages')
  await page.getByRole('button', { name: 'Sort 2 messages' }).click()

  await expect(page.getByRole('banner').getByText('Live run')).toBeVisible()
  expect(sent).toEqual({
    runs: [{ event: 'own_messages', country: 'PH' }],
    lists: [{ messages: ['Trapped on the roof, 4 people', 'The road is open'] }],
  })
  await showSection(page, 'Queue')
  const queue = page.getByRole('list', { name: 'Dispatcher queue' })
  await expect(queue.getByRole('listitem').first()).toBeVisible()
  await expect(queue.getByText(/T\+/)).toHaveCount(0)

  await showSection(page, 'Controls')
  await expect(page.getByRole('heading', { name: 'Your messages' })).toBeVisible()
  await expect(page.getByText('Not measured on these messages').first()).toBeVisible({ timeout: 10_000 })
  await expect(page.getByText('Guarantee holds')).toHaveCount(0)
  for (const name of ['Activity log', 'Work on this with others', 'Add messages', 'Send them from a program']) {
    await page.getByRole('heading', { name }).click()
  }
  await expect(page.getByLabel('Command that adds a message')).toContainText('/import')
  await page.getByRole('button', { name: 'Check the sealed log' }).click()
  await expect(page.getByText('7 sealed entries, unbroken.')).toBeVisible()
  // The stream drops once and comes back; axe judges the resting page.
  await expect(page.getByRole('status').filter({ hasText: 'Reconnecting' })).toHaveCount(0, { timeout: 10_000 })
  await expectNoSeriousA11yIssues(page, "controls of a visitor's own list")

  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download the result (CSV)' }).click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/^siaga-.+\.csv$/)
  const [header, first] = readFileSync(await file.path(), 'utf8').split('\r\n')
  expect(header).toBe('\uFEFForder,status,score,type,word of distress,place,message')
  expect(first).toMatch(/^1,/)
})

test('compares the queue with the marks a file brings', async ({ page }, testInfo) => {
  await serverUp(page, testInfo)
  await page.goto('/console?event=own_messages')
  await page.locator('input[type="file"]').setInputFiles({
    name: 'marked.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('text,urgent\nTrapped on the roof,yes\nMy brother is missing,yes\nThe road is open,no\n'),
  })
  await expect(page.getByText('3 of 300 messages · 2 marked as urgent')).toBeVisible()
  await page.getByRole('button', { name: 'Sort 3 messages' }).click()
  await expect(page.getByRole('banner').getByText('Live run')).toBeVisible()
  await showSection(page, 'Controls')
  await expect(page.getByText(`${sorted} of ${sorted} sorted`)).toBeVisible({ timeout: 10_000 })
  const comparison = page.getByRole('region', { name: 'Did the line miss any?' })
  await expect(comparison).toContainText('2 of 3 messages are marked as urgent. 1 is in the queue, 1 was set aside:')
  await expect(comparison.getByRole('listitem')).toHaveText(['My brother is missing'])
  await expectNoSeriousA11yIssues(page, 'the comparison with the marks')
})

test('says how many of the messages it set aside can be urgent', async ({ page }, testInfo) => {
  await serverUp(page, testInfo)
  const actions: unknown[] = []
  await page.route('**/v1/messages/*/actions', (route) => {
    actions.push(route.request().postDataJSON())
    return route.fulfill({ json: fixtureJson<Examples<unknown>>('api/action-applied.json').examples[0] })
  })
  await page.goto('/console?event=own_messages')
  await page.getByLabel('Messages, one a line').fill('Trapped on the roof')
  await page.getByRole('button', { name: 'Sort 1 message' }).click()
  await expect(page.getByRole('banner').getByText('Live run')).toBeVisible()
  await showSection(page, 'Controls')
  await drawMessage(page)
  const size = belowLine.items.length
  await page.getByRole('button', { name: 'Urgent', exact: true }).click()
  await expect(page.getByTestId('spot-result')).toContainText(`Read 1 of ${size}, 1 urgent. With 95% confidence at most `)
  await expectNoSeriousA11yIssues(page, 'the check of what was set aside')
  const found = page.getByRole('list', { name: 'Urgent messages found' })
  await found.getByRole('button', { name: 'SAR' }).click()
  await expect(found.getByText('Assigned: SAR')).toBeVisible()
  expect(actions).toEqual([{ action: 'assign', role: 'sar' }])
  for (let read = 1; read < size; read++) await page.getByRole('button', { name: 'Not urgent' }).click()
  await expect(page.getByTestId('spot-result')).toHaveText(`You read all ${size}: 1 is urgent.`)
})

test('opens the same run again after a reload, or on another screen', async ({ page }, testInfo) => {
  const sent = await serverUp(page, testInfo)
  await page.goto('/console?event=own_messages')
  await page.getByLabel('Messages, one a line').fill('Trapped on the roof')
  await page.getByRole('button', { name: 'Sort 1 message' }).click()
  await expect(page.getByRole('banner').getByText('Live run')).toBeVisible()
  await expect(page).toHaveURL(/\?event=own_messages&run=01a2456e-/)

  await page.reload()
  await expect(page.getByRole('banner').getByText('Live run')).toBeVisible()
  await showSection(page, 'Controls')
  await expect(page.getByText(`${sorted} of ${sorted} sorted`)).toBeVisible({ timeout: 10_000 })
  expect(sent.runs).toHaveLength(1)

  await page.getByRole('button', { name: 'Start over' }).click()
  await expect(page.getByRole('heading', { name: 'Sort your own messages' })).toBeVisible()
  await expect(page).toHaveURL(/\?event=own_messages$/)
})

test('leads to the run that colleagues have open', async ({ page }, testInfo) => {
  const sent = await serverUp(page, testInfo, { signIn: true })
  await page.goto('/console?event=own_messages')
  const link = page.getByRole('navigation', { name: 'Open runs' }).getByRole('link', { name: /^Your messages, started / })
  await expect(link).toBeVisible()
  await expectNoSeriousA11yIssues(page, 'the start screen with an open run')
  await link.click()
  await expect(page.getByRole('banner').getByText('Live run')).toBeVisible()
  expect(sent.runs).toEqual([])
})

test('says when the run of a link is over', async ({ page }, testInfo) => {
  await serverUp(page, testInfo)
  await page.route('**/v1/runs/*', (route) => route.fulfill({ status: 404, json: { code: 'not_found', message: 'run not found' } }))
  await page.goto('/console?run=01a2456e-824e-7000-8000-000000000001')
  await expect(page.getByRole('heading', { name: 'This run is over' })).toBeVisible()
  await expectNoSeriousA11yIssues(page, 'a run that is over')
  await page.getByRole('button', { name: 'Start a new run' }).click()
  await expect(page.getByRole('heading', { name: 'Replay a disaster' })).toBeVisible()
  await expect(page).toHaveURL(/\/console$/)
})

test('leads from the own list back to the replays', async ({ page }, testInfo) => {
  await serverUp(page, testInfo)
  await page.goto('/console?event=own_messages')
  await page.getByRole('link', { name: 'Replay a disaster instead' }).click()
  await expect(page.getByRole('heading', { name: 'Replay a disaster' })).toBeVisible()
  await expect(page).toHaveURL(/\/console\??$/)
})

test('brings the visitor back to the form with the list still in it when the server refuses it', async ({ page }, testInfo) => {
  await serverUp(page, testInfo)
  const refused = { code: 'payload_too_large', message: 'a message text is larger than 4 KB' }
  await page.route('**/v1/runs/*/import', (route) => route.fulfill({ status: 413, json: refused }))
  await page.goto('/console?event=own_messages')
  await page.getByLabel('Messages, one a line').fill('Trapped on the roof')
  await page.getByRole('button', { name: 'Sort 1 message' }).click()
  await expect(page.getByRole('heading', { name: 'Your messages could not be sorted' })).toBeVisible()
  await expect(page.getByText(refused.message)).toBeVisible()
  await page.getByRole('button', { name: 'Try again' }).click()
  await expect(page.getByLabel('Messages, one a line')).toHaveValue('Trapped on the roof')
})

for (const { pointer, min, use } of POINTERS) {
  test.describe(`with ${pointer}`, () => {
    test.use(use)

    test(`the form for own messages has controls of at least ${min}px`, async ({ page }, testInfo) => {
      await serverUp(page, testInfo)
      await page.goto('/console?event=own_messages')
      await page.getByRole('button', { name: 'Use a practice list' }).click()
      expect(await undersized(page, { min }), 'form').toEqual([])
      await page.getByRole('button', { name: /^Sort \d+ messages$/ }).click()
      await expect(page.getByRole('banner').getByText('Live run')).toBeVisible()
      await showSection(page, 'Controls')
      for (const name of ['Activity log', 'Work on this with others', 'Add messages', 'Send them from a program']) {
        await page.getByRole('heading', { name }).click()
      }
      await drawMessage(page)
      await page.getByRole('button', { name: 'Urgent', exact: true }).click()
      expect(await undersized(page, { min }), 'controls').toEqual([])
    })
  })
}
