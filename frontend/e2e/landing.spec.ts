import { expect, test, type Locator, type Page } from '@playwright/test'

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

test('nothing loops or travels under reduced motion, and short fades stay', async ({ page, reducedMotion }) => {
  test.skip(reducedMotion !== 'reduce')
  await page.goto('/#problem')
  const styles = (locator: Locator) =>
    locator.evaluate((element) => {
      const { animationName, transitionProperty, transitionDuration } = getComputedStyle(element)
      return { animationName, moves: transitionProperty.includes('transform'), transitionDuration }
    })
  await expect.poll(() => styles(page.locator('.landing-strip'))).toMatchObject({ animationName: 'none' })
  const press = await styles(page.getByRole('main').getByRole('link', { name: 'Open live console' }).first())
  expect(press).toMatchObject({ moves: false, transitionDuration: '0.12s' })
})

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true })

  test('controls are at least 44px tall, and lists do not zoom a phone', async ({ page, viewport }) => {
    await page.goto('/#evidence')
    await expect(page.getByRole('combobox', { name: 'Event' })).toBeVisible()
    await page.waitForLoadState('networkidle')
    const controls = await page
      .locator('main :is(button, select, label:has([type="radio"]), label:has([role="switch"]))')
      .evaluateAll((nodes) =>
        nodes
          .filter((node) => !(node.getAttribute('role') === 'switch' && node.closest('label')))
          .map((node) => ({
            name: `${node.tagName.toLowerCase()} "${(node.textContent ?? '').trim().slice(0, 30)}"`,
            height: (node as HTMLElement).offsetHeight,
            field: node.tagName === 'SELECT',
            text: parseFloat(getComputedStyle(node).fontSize),
          })),
      )
    expect(controls.length).toBeGreaterThan(8)
    expect(controls.filter((control) => control.height < 44)).toEqual([])
    if ((viewport?.width ?? 0) < 640) expect(controls.filter((control) => control.field && control.text < 16)).toEqual([])
  })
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
