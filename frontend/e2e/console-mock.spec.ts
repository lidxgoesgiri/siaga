import { expect, test } from '@playwright/test'
import { expectNoSeriousA11yIssues, POINTERS, showSection, stubBasemap, undersized } from './helpers'

// The mock recording lasts about 45 s at its recorded 300×; rate=6 plays it in under 8 s.
const MOCK_URL = '/console?source=mock&rate=6'

test.beforeEach(async ({ page }) => {
  await stubBasemap(page)
})

test('plays a mock replay end to end', async ({ page }) => {
  // 25 s alone, but close to the usual minute beside other tests: a whole run and four looks by axe.
  test.slow()
  await page.goto(MOCK_URL)
  await expect(page.getByRole('heading', { name: 'Replay a disaster' })).toBeVisible()
  await expect(page.getByText('Mock run: synthetic fixture data')).toBeVisible()
  await expectNoSeriousA11yIssues(page, 'setup')
  await page.getByRole('button', { name: 'Start replay' }).click()

  // The queue above the τ line, each card with a data-origin label.
  await showSection(page, 'Queue')
  const above = page.getByRole('list', { name: 'Dispatcher queue' })
  await expect(above.getByRole('listitem').first()).toBeVisible()
  await expect(page.getByRole('separator', { name: /Threshold line/ })).toContainText('limit 5%')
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
  await expect(page.getByText('Sent to an external AI model that may log text. Do not enter personal data.')).toBeVisible()
  await expectNoSeriousA11yIssues(page, 'controls')
})

test('pauses, resumes and keeps actioned cards in place after an alpha change', async ({ page }) => {
  await page.goto('/console?source=mock&rate=2')
  await page.getByRole('button', { name: 'Start replay' }).click()
  await showSection(page, 'Queue')
  const above = page.getByRole('list', { name: 'Dispatcher queue' })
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
  await expect(page.getByRole('separator', { name: /Threshold line/ })).toContainText('limit 10%')
  await expect(page.locator(`article[data-card-id="${id}"]`)).toContainText('Acknowledged')

  await showSection(page, 'Controls')
  await page.getByRole('button', { name: 'Resume' }).click()
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.getByRole('button', { name: 'New replay' })).toBeVisible()
})

test('shows the whole card that the map or a shortcut is about', async ({ page }) => {
  await page.goto(MOCK_URL)
  await page.getByRole('button', { name: 'Start replay' }).click()
  const above = page.getByRole('list', { name: 'Dispatcher queue' })
  await expect(above.getByRole('listitem').first()).toBeVisible()
  await showSection(page, 'Controls')
  await expect(page.getByRole('button', { name: 'New replay' })).toBeVisible({ timeout: 20_000 })

  const focused = page.locator('article:focus')
  const incidents = page.getByRole('list', { name: 'Incident list' }).getByRole('button')
  for (const place of [0, 1, 2]) {
    await showSection(page, 'Map')
    await incidents.nth(place).click()
    const member = page.getByRole('region', { name: 'Selected incident' }).getByRole('listitem').last()
    const text = await member.getByRole('paragraph').innerText()
    // Two frames after it gets the focus: the list must jump to the card, not fly past it.
    const topAtOnce = page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const onFocus = ({ target }: FocusEvent) => {
            if (!(target instanceof HTMLElement) || !target.dataset.cardId) return
            document.removeEventListener('focusin', onFocus)
            requestAnimationFrame(() => requestAnimationFrame(() => resolve(target.getBoundingClientRect().top)))
          }
          document.addEventListener('focusin', onFocus)
        }),
    )
    await member.getByRole('button', { name: 'Show in queue' }).click()
    await expect(focused).toContainText(text)
    await expect(focused).toBeInViewport({ ratio: 1 })
    const restingTop = await focused.evaluate((card) => card.getBoundingClientRect().top)
    expect(Math.abs((await topAtOnce) - restingTop)).toBeLessThan(20)
  }

  // The τ bar stays on screen, so the queue can have the focus while its active card is far away.
  await above.locator('article').filter({ hasText: 'Urgent' }).first().focus()
  await page.getByTestId('queue-scroll').evaluate((queue) => queue.scrollTo(0, queue.scrollHeight))
  await page.getByRole('button', { name: /^Go to Summary/ }).focus()
  await page.keyboard.press('a')
  await expect(focused).toContainText('Acknowledged')
  await expect(focused).toBeInViewport({ ratio: 1 })
})

test('lets a person decide what the incident agent drafted, and take it back', async ({ page }) => {
  await page.goto(MOCK_URL)
  await page.getByRole('button', { name: 'Start replay' }).click()
  await expect(page.getByRole('list', { name: 'Dispatcher queue' }).getByRole('listitem').first()).toBeVisible()
  await showSection(page, 'Controls')
  await expect(page.getByRole('button', { name: 'New replay' })).toBeVisible({ timeout: 20_000 })
  await showSection(page, 'Queue')
  const drafts = page.getByRole('region', { name: /^Drafts to decide/ })
  const first = drafts.getByRole('article').first()

  // Its steps say who did what, and why the check in code sent it back.
  await first.getByRole('button', { name: /sent back once/ }).click()
  const steps = first.getByRole('list', { name: 'Steps' })
  await expect(steps).toContainText('Sent back: The number 2 is in no cited report.')
  await expect(steps).toContainText('Agrees: One team can do this on one trip.')
  await expectNoSeriousA11yIssues(page, 'drafts')

  // Cards on the move, as when a draft opens and pushes them down, pass under its buttons.
  const pressed = await first.getByRole('button', { name: 'Approve', exact: true }).evaluate((approve) => {
    const card = document.querySelector<HTMLElement>('[aria-label="Dispatcher queue"] > *') as HTMLElement
    approve.scrollIntoView({ block: 'center' })
    const { left, top, width, height } = approve.getBoundingClientRect()
    card.style.transform = `translateY(${top - card.getBoundingClientRect().top}px)`
    const onTop = document.elementFromPoint(left + width / 2, top + height / 2)
    card.style.transform = 'none'
    return approve.contains(onTop)
  })
  expect(pressed).toBe(true)

  // The approval folds the draft and opens the next one, perhaps under the pointer: a double click
  // must not approve that one too.
  const assigned = page.getByRole('list', { name: 'Dispatcher queue' }).getByText(/^Assigned: SAR/)
  const before = await assigned.count()
  await first.getByRole('button', { name: 'Approve', exact: true }).dblclick()
  await expect(drafts.getByText(/^Approved/)).toHaveCount(1)
  await expect(assigned).toHaveCount(before + 2)
  await expect(drafts.getByRole('button', { name: 'Approve', exact: true })).toHaveCount(1)
  await first.getByRole('button', { name: 'Undo' }).click()
  await expect(assigned).toHaveCount(before)

  // Left alone, it is sent when the time to undo is over.
  await first.getByRole('button', { name: 'Approve', exact: true }).click()
  await expect(first.getByRole('button', { name: 'Undo' })).toHaveCount(0, { timeout: 10_000 })
  await expect(first).toContainText('Approved')
  await expect(assigned).toHaveCount(before + 2)
})

test('finds the cards in place when the Queue tab is opened again at once', async ({ page, viewport }) => {
  test.skip((viewport?.width ?? 0) >= 768, 'The sections are tabs on phones only.')
  await page.goto(MOCK_URL)
  await page.getByRole('button', { name: 'Start replay' }).click()
  const third = page.getByRole('list', { name: 'Dispatcher queue' }).getByRole('listitem').nth(2)
  await expect(third).toBeVisible()
  await showSection(page, 'Controls')
  await page.getByRole('button', { name: 'Pause' }).click()
  await showSection(page, 'Queue')
  await expect.poll(() => third.evaluate((item) => item.style.transform)).toBe('none')
  // Pressed inside the page: two clicks from here can take longer than the cards' layout animation.
  const offset = await third.evaluate(async (item) => {
    const twoFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const { top } = item.getBoundingClientRect()
    for (const tab of ['map', 'queue']) {
      document.getElementById(`console-tab-${tab}`)?.click()
      await twoFrames()
    }
    return Math.abs(item.getBoundingClientRect().top - top)
  })
  expect(offset).toBeLessThan(1)
})

for (const { pointer, min, use } of POINTERS) {
  test.describe(`with ${pointer}`, () => {
    test.use(use)

    test(`controls are at least ${min}px each way, and fields do not zoom a phone`, async ({ page }) => {
      await page.goto(MOCK_URL)
      const start = page.getByRole('button', { name: 'Start replay' })
      await expect(start).toBeVisible()
      expect(await undersized(page, { min }), 'before the run').toEqual([])
      await start.click()

      const above = page.getByRole('list', { name: 'Dispatcher queue' })
      await expect(above.getByRole('listitem').first()).toBeVisible()
      await showSection(page, 'Controls')
      await expect(page.getByRole('button', { name: 'New replay' })).toBeVisible({ timeout: 20_000 })
      await page.getByText('Try a message').click()
      expect(await undersized(page, { min }), 'controls').toEqual([])

      await showSection(page, 'Map')
      await page.getByRole('list', { name: 'Incident list' }).getByRole('button').first().click()
      await expect(page.getByRole('button', { name: 'Zoom in' })).toBeVisible()
      expect(await undersized(page, { min }), 'map').toEqual([])

      await showSection(page, 'Queue')
      const card = above.locator('article').filter({ hasText: 'Urgent' }).first()
      for (const menu of ['Assign', 'Wrong class']) {
        await card.getByRole('button', { name: menu }).click()
        expect(await undersized(page, { min }), menu).toEqual([])
      }
    })
  })
}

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
