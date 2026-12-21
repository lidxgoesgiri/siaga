import { expect, test, type Page } from '@playwright/test'

/** The page's `scroll-padding-top`: where a section starts, just below the 57px header. */
const SECTION_TOP = 72

const topOf = (page: Page, selector: string) =>
  page.locator(selector).evaluate((element) => Math.round(element.getBoundingClientRect().top))

test('the first click on a section link lands on that section', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#evidence')).toHaveCount(0)
  const nav = page.getByRole('navigation', { name: 'Main' })
  const menu = nav.getByRole('button', { name: 'Open navigation menu' })
  if (await menu.isVisible()) await menu.click()
  await nav.getByRole('link', { name: 'Evidence' }).click()
  await expect(page.locator('#evidence')).toHaveCount(1)
  // The result files above it are in, so the page no longer grows.
  await page.waitForLoadState('networkidle')
  await expect.poll(() => topOf(page, '#evidence')).toBe(SECTION_TOP)
})

test('moving focus through the header leaves the page where it is', async ({ page }) => {
  await page.goto('/#evidence')
  await page.waitForLoadState('networkidle')
  await expect.poll(() => topOf(page, '#evidence')).toBe(SECTION_TOP)
  await page.getByRole('link', { name: 'Siaga home' }).focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  expect(await topOf(page, '#evidence')).toBe(SECTION_TOP)
})
