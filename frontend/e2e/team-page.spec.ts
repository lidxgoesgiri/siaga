import { expect, test, type Page } from '@playwright/test'
import { expectNoSeriousA11yIssues, fixtureJson, liveRun, openControls, POINTERS, scan, undersized } from './helpers'

type Board = { assignments: { id: string; state: string; state_at: string | null }[] }
const [sar, medical] = fixtureJson<{ examples: [Board, Board] }>('api/team-board.json').examples
const sarPage = `/team/${liveRun.team_keys.sar}`

/** Plays the server behind a team's page, which keeps the team's answers. */
async function playTeam(page: Page) {
  const board = structuredClone(sar)
  await page.route('**/v1/teams/**', (route) => {
    const request = route.request()
    if (request.method() === 'GET') return route.fulfill({ json: board })
    const answered = board.assignments.find(({ id }) => request.url().endsWith(`/assignments/${id}`))!
    Object.assign(answered, request.postDataJSON(), { state_at: '2026-12-05T09:40:00.000Z' })
    return route.fulfill({ status: 204 })
  })
}

test('the code in the console leads to the page of the chosen team', async ({ page }, testInfo) => {
  await openControls(page, testInfo, 'Teams in the field')
  await page.getByRole('group', { name: 'Team' }).getByRole('button', { name: 'Medical' }).click()
  const link = page.getByRole('link', { name: 'Open the Medical page' })
  await expect(link).toHaveAttribute('href', new RegExp(`^http.*/team/${liveRun.team_keys.medical}$`))
  expect(await scan(page, page.getByRole('img', { name: 'QR code of the Medical link' }))).toBe(await link.getAttribute('href'))
  await expectNoSeriousA11yIssues(page, "the teams' links")
  await page.context().route('**/v1/teams/*', (route) => route.fulfill({ json: medical }))
  const popup = page.waitForEvent('popup')
  await link.click()
  await expect((await popup).getByRole('heading', { name: 'Medical team' })).toBeVisible()
})

test('a team takes a job on its page, and says when it is done', async ({ page }) => {
  await playTeam(page)
  await page.goto(sarPage)
  await expect(page).toHaveTitle('(1) SAR team · Siaga')
  await expect(page.getByText('This is a replay: nobody waits for help.')).toBeVisible()
  await expectNoSeriousA11yIssues(page, "a team's page")

  await page.getByRole('button', { name: 'Take it' }).click()
  const done = page.getByRole('button', { name: 'Done', exact: true })
  await expect(done).toBeVisible()
  await expect(page).toHaveTitle('SAR team · Siaga')
  await done.click()
  await expect(page.getByText('Nothing left to do.')).toBeVisible()
  await page.getByRole('heading', { name: 'Done (2)' }).click()
  await expect(page.getByRole('button', { name: 'Not done yet' })).toHaveCount(2)
  await expectNoSeriousA11yIssues(page, "a team's page with all its jobs done")
})

for (const { pointer, min, use } of POINTERS) {
  test.describe(`with ${pointer}`, () => {
    test.use(use)

    test(`the teams' links and their page have controls of at least ${min}px`, async ({ page }, testInfo) => {
      await openControls(page, testInfo, 'Teams in the field')
      await expect(page.getByRole('link', { name: 'Open the SAR page' })).toBeVisible()
      expect(await undersized(page, { min }), 'controls').toEqual([])
      await playTeam(page)
      await page.goto(sarPage)
      await expect(page.getByRole('button', { name: 'Take it' })).toBeVisible()
      expect(await undersized(page, { min }), "a team's page").toEqual([])
    })
  })
}
