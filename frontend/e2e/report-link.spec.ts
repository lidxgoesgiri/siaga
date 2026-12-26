import { expect, test, type Page, type TestInfo } from '@playwright/test'
import { expectNoSeriousA11yIssues, fixtureText, liveRun as run, openControls, POINTERS, scan, undersized } from './helpers'

const reportPage = `/report/${run.report_key}`
/** A card the mock run keeps in its queue. */
const queued = fixtureText('sse/mock-run.ndjson')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line) as { event: string; data: { cards: { id: string }[] } })
  .findLast(({ event }) => event === 'queue.snapshot')!.data.cards[0]!.id

/** Starts a live replay and opens the message box. */
async function openMessageBox(page: Page, testInfo: TestInfo) {
  await page.route('**/v1/runs/*/messages', (route) => route.fulfill({ status: 202, json: { id: queued } }))
  await openControls(page, testInfo, 'Try a message')
}

test('the code in the console leads to the page that sends a report', async ({ page }, testInfo) => {
  await openMessageBox(page, testInfo)
  const link = page.getByRole('link', { name: 'Open the report page' })
  const code = page.getByRole('img', { name: 'QR code of the report link' })
  await expect(link).toHaveAttribute('href', new RegExp(`^http.*${reportPage}$`))
  expect(await scan(page, code)).toBe(await link.getAttribute('href'))
  await expectNoSeriousA11yIssues(page, 'the report link')
  const popup = page.waitForEvent('popup')
  await link.click()
  await expect((await popup).getByRole('heading', { name: 'Send a report' })).toBeVisible()
})

test('the report page sends what a person writes, until the desk ends its run', async ({ page }) => {
  const sent: unknown[] = []
  let ended = false
  await page.route('**/v1/reports/*', (route) => {
    sent.push([new URL(route.request().url()).pathname, route.request().postDataJSON()])
    return ended ? route.fulfill({ status: 409, json: { code: 'conflict', message: 'the run has ended' } }) : route.fulfill({ status: 204 })
  })
  await page.goto(reportPage)
  await expect(page).toHaveTitle('Send a report · Siaga')
  await expect(page.getByText('This is a demonstration: nobody will be sent.')).toBeVisible()
  await expectNoSeriousA11yIssues(page, 'the report page')

  const report = page.getByLabel('Your report')
  await report.fill('Six people on a roof in Naga')
  await page.getByRole('button', { name: 'Send report' }).click()
  await expect(page.getByRole('status')).toHaveText('Report sent. The desk has it.')
  await expect(report).toHaveValue('')

  ended = true
  await report.fill('The bridge is gone')
  await page.getByRole('button', { name: 'Send report' }).click()
  await expect(page.getByRole('status')).toContainText('This link takes no more reports')
  await expect(report).toHaveValue('The bridge is gone')
  expect(sent).toEqual([
    [`/v1/reports/${run.report_key}`, { text: 'Six people on a roof in Naga' }],
    [`/v1/reports/${run.report_key}`, { text: 'The bridge is gone' }],
  ])
})

test('a report that names no town gets the question where it is', async ({ page }) => {
  const report = '01a2456e-0000-7000-8000-00000000000a'
  const sent: unknown[] = []
  await page.route('**/v1/reports/**', (route) => {
    sent.push([new URL(route.request().url()).pathname, route.request().postDataJSON()])
    return route.fulfill({ json: { report, place: sent.length === 1 ? null : 'Naga' } })
  })
  await page.goto(reportPage)
  await page.getByLabel('Your report').fill('Six people on a roof')
  await page.getByRole('button', { name: 'Send report' }).click()
  const where = page.getByLabel('Where is it?')
  await expect(where).toBeFocused()
  await expect(page.getByRole('status')).toHaveText('Report sent. The desk has it.')
  await expectNoSeriousA11yIssues(page, 'the question where a report is')
  expect(await undersized(page, { min: 24 }), 'the question').toEqual([])

  await where.fill('Naga, by the bridge')
  await page.getByRole('button', { name: 'Send the place' }).click()
  await expect(page.getByRole('status')).toHaveText('Thank you. On the map your report stands at Naga.')
  await expect(page.getByLabel('Your report')).toHaveValue('')
  expect(sent).toEqual([
    [`/v1/reports/${run.report_key}`, { text: 'Six people on a roof' }],
    [`/v1/reports/${run.report_key}/${report}`, { text: 'Naga, by the bridge' }],
  ])
})

test('what a message became leads to its card, and the page around the panels stays put', async ({ page }, testInfo) => {
  await openMessageBox(page, testInfo)
  await page.getByLabel('Message', { exact: true }).fill('We are trapped')
  await page.getByRole('button', { name: 'Send to the gate' }).click()
  const show = page.getByRole('button', { name: 'Show in queue' })
  await expect(show).toBeVisible()
  // What reaches past the panel makes the page around it scroll, and its header goes out of sight.
  const past = () => page.locator('#console-main').evaluate(({ parentElement: all }) => all!.scrollHeight - all!.clientHeight)
  expect(await past()).toBe(0)
  await show.click()
  await expect(page.locator(`article[data-card-id="${queued}"]`)).toBeInViewport()
  expect(await past()).toBe(0)
})

for (const { pointer, min, use } of POINTERS) {
  test.describe(`with ${pointer}`, () => {
    test.use(use)

    test(`the report link and its page have controls of at least ${min}px`, async ({ page }, testInfo) => {
      await openMessageBox(page, testInfo)
      await expect(page.getByRole('link', { name: 'Open the report page' })).toBeVisible()
      expect(await undersized(page, { min }), 'controls').toEqual([])
      await page.goto(reportPage)
      await expect(page.getByRole('heading', { name: 'Send a report' })).toBeVisible()
      expect(await undersized(page, { min }), 'the report page').toEqual([])
    })
  })
}
