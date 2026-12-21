import { expect, test } from '@playwright/test'
import { expectNoSeriousA11yIssues, showSection, stubBasemap } from './helpers'

// The mock recording lasts about 45 s at its recorded 300×; rate=6 plays it in under 8 s.
const MOCK_URL = '/console?source=mock&rate=6'

test.beforeEach(async ({ page }) => {
  await stubBasemap(page)
})

test('plays a mock replay end to end', async ({ page }) => {
  await page.goto(MOCK_URL)
  await expect(page.getByRole('heading', { name: 'Replay a disaster' })).toBeVisible()
  await expect(page.getByText('Mock run: synthetic fixture data')).toBeVisible()
  await expectNoSeriousA11yIssues(page, 'setup')
  await page.getByRole('button', { name: 'Start replay' }).click()

  // Queue: urgent cards above the τ line, each with a data-origin label.
  await showSection(page, 'Queue')
  const above = page.getByRole('list', { name: 'Above the line' })
  await expect(above.getByRole('listitem').first()).toBeVisible()
  await expect(page.getByRole('separator', { name: /Threshold line/ })).toContainText('α 5%')
  await expect(above.getByRole('listitem').first().getByText('Data origin:')).toHaveCount(1)
  await expect(above.getByText('Urgent').first()).toBeVisible()

  // The run plays to its end; the queue keeps its cards for the dispatcher.
  await showSection(page, 'Controls')
  await expect(page.getByRole('button', { name: 'New replay' })).toBeVisible({ timeout: 20_000 })
  await expect(page.getByText('Stopped', { exact: true })).toBeVisible()
  await showSection(page, 'Queue')
  // Only now: a card that is still fading in has no contrast to judge.
  await expectNoSeriousA11yIssues(page, 'queue')

  // Shortcuts work while the queue has focus: a acknowledges, u takes it back, t opens Assign.
  const firstUrgent = above.locator('article').filter({ hasText: 'Urgent' }).first()
  const firstId = await firstUrgent.getAttribute('data-card-id')
  await firstUrgent.focus()
  await page.keyboard.press('a')
  const acknowledged = page.locator(`article[data-card-id="${firstId}"]`)
  await expect(acknowledged).toContainText('Acknowledged')
  await page.keyboard.press('u')
  await expect(acknowledged).toContainText('Urgent')
  await page.keyboard.press('a')
  await expect(acknowledged).toContainText('Acknowledged')

  const second = above.locator('article').filter({ hasText: 'Urgent' }).first()
  const secondId = await second.getAttribute('data-card-id')
  await second.focus()
  await page.keyboard.press('t')
  await expect(page.getByRole('group', { name: /Assign to/ })).toBeVisible()
  await page.getByRole('button', { name: 'Medical', exact: true }).click()
  await expect(page.locator(`article[data-card-id="${secondId}"]`)).toContainText('Assigned: Medical')

  // ...but not while typing elsewhere.
  await page.getByRole('button', { name: /Summary below the line/ }).click()
  const search = page.getByRole('searchbox', { name: 'Search the summary' })
  await search.fill('a')
  await search.press('a')
  await expect(search).toHaveValue('aa')
  await search.fill('flood')
  await expect(page.getByText(/\d+ match/)).toBeVisible()

  // Wrong class saves an audit label.
  const third = above.locator('article').filter({ hasText: 'Urgent' }).first()
  await third.getByRole('button', { name: 'Wrong class' }).click()
  await third.getByRole('combobox', { name: /Correct class/ }).selectOption('caution_and_advice')
  await third.getByRole('button', { name: 'Save label' }).click()
  await expect(page.getByText('Wrong class: Caution and advice').first()).toBeVisible()

  // Map with OpenStreetMap attribution and the incident list. The map followed the incidents as
  // they came, so no marker is outside it.
  await showSection(page, 'Map')
  const incidents = page.getByRole('list', { name: 'Incident list' }).getByRole('listitem')
  await expect(incidents.first()).toBeVisible()
  const markers = page.locator('.siaga-marker')
  await expect(markers).toHaveCount(await incidents.count())
  for (const marker of await markers.all()) await expect(marker).toBeInViewport()
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('OpenStreetMap')
  await page.getByRole('list', { name: 'Incident list' }).getByRole('button').first().click()
  await expect(page.getByRole('region', { name: 'Selected incident' })).toBeVisible()
  // The details take room from the map, which fits the incidents again.
  for (const marker of await markers.all()) await expect(marker).toBeInViewport({ ratio: 1 })
  await expectNoSeriousA11yIssues(page, 'map')

  // Controls: both guarantees, the dial, LLM down.
  await showSection(page, 'Controls')
  await expect(page.getByRole('heading', { name: /Urgent messages, combined/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: /Requests for help/ })).toBeVisible()
  await expect(page.getByText('Guarantee holds').first()).toBeVisible()

  const dial = page.getByRole('radiogroup', { name: 'Missed-urgent limit α' })
  await dial.getByRole('radio', { name: '2%' }).click()
  await expect(dial.getByRole('radio', { name: '2%' })).toHaveAttribute('aria-checked', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(dial.getByRole('radio', { name: '5%' })).toHaveAttribute('aria-checked', 'true')

  // The recording itself simulates an outage near its end; bring the LLM back, then take it down.
  await expect(page.getByRole('status').filter({ hasText: 'LLM down (simulated)' })).toBeVisible()
  const llmDown = page.getByRole('button', { name: 'Simulate LLM down' })
  await expect(llmDown).toHaveAttribute('aria-pressed', 'true')
  await llmDown.click()
  await expect(llmDown).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByRole('status').filter({ hasText: 'LLM on' })).toBeVisible()
  await llmDown.click()
  await expect(llmDown).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('status').filter({ hasText: 'LLM down (simulated)' })).toBeVisible()
  await expect(page.getByText(/both guarantees still apply/)).toBeVisible()

  await page.getByText('Try a message').click()
  await expect(page.getByText('Sent to a free LLM provider that may log text. Do not enter personal data.')).toBeVisible()
  await expectNoSeriousA11yIssues(page, 'controls')
})

test('pauses, resumes and keeps actioned cards in place after an alpha change', async ({ page }) => {
  await page.goto('/console?source=mock&rate=2')
  await page.getByRole('button', { name: 'Start replay' }).click()
  await showSection(page, 'Queue')
  const above = page.getByRole('list', { name: 'Above the line' })
  await expect(above.getByRole('listitem').nth(2)).toBeVisible({ timeout: 15_000 })

  const card = above.locator('article').filter({ hasText: 'Urgent' }).first()
  const id = await card.getAttribute('data-card-id')
  await card.getByRole('button', { name: 'Acknowledge' }).click()
  await expect(page.locator(`article[data-card-id="${id}"]`)).toContainText('Acknowledged')

  await showSection(page, 'Controls')
  await page.getByRole('button', { name: 'Pause' }).click()
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible()
  await page.getByRole('radiogroup', { name: 'Missed-urgent limit α' }).getByRole('radio', { name: '10%' }).click()

  await showSection(page, 'Queue')
  await expect(page.getByRole('separator', { name: /Threshold line/ })).toContainText('α 10%')
  await expect(page.locator(`article[data-card-id="${id}"]`)).toContainText('Acknowledged')

  await showSection(page, 'Controls')
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.getByRole('button', { name: 'New replay' })).toBeVisible()
})

test('lets a keyboard skip the header', async ({ page }) => {
  await page.goto(MOCK_URL)
  await expect(page.getByRole('heading', { name: 'Replay a disaster' })).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(page.getByRole('link', { name: 'Skip to console' })).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  await expect(page.getByRole('main').locator(':focus')).toHaveCount(1)
})

test('announces new urgent cards in a polite live region', async ({ page }) => {
  await page.goto(MOCK_URL)
  await page.getByRole('button', { name: 'Start replay' }).click()
  await expect(page.getByTestId('live-announcer')).toHaveText(/new urgent message/, { timeout: 10_000 })
  await expect(page.getByTestId('live-announcer')).toHaveAttribute('aria-live', 'polite')
})
