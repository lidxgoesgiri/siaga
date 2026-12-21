import { expect, test, type Locator, type Page } from '@playwright/test'
import { expectNoSeriousA11yIssues } from './helpers'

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

test('every section passes axe once it has been seen', async ({ page, reducedMotion }) => {
  // With motion allowed the post strip never comes to rest, which this check waits for.
  test.skip(reducedMotion !== 'reduce')
  await page.goto('/#architecture')
  await expect(page.locator('#architecture')).toHaveCount(1)
  await page.waitForLoadState('networkidle')
  const sections = page.locator('main section')
  expect(await sections.count()).toBeGreaterThan(6)
  for (const section of await sections.all()) {
    await section.evaluate((node) => node.scrollIntoView())
    await page.waitForTimeout(100)
  }
  await expectNoSeriousA11yIssues(page, 'landing')
})

test.describe('on a touch screen', () => {
  test.use({ hasTouch: true, isMobile: true })

  test('controls are at least 44px each way, and lists do not zoom a phone', async ({ page, viewport }) => {
    await page.goto('/#evidence')
    await expect(page.getByRole('combobox', { name: 'Event' })).toBeVisible()
    await page.waitForLoadState('networkidle')
    const controls = await page
      .locator('main :is(button, select, label:has([type="radio"]), label:has([role="switch"]))')
      .evaluateAll((nodes) =>
        nodes
          // The switch is pressed through its label, and terms inside a sentence follow its line height.
          .filter((node) => !(node.getAttribute('role') === 'switch' && node.closest('label')) && !node.closest('p'))
          .map((node) => ({
            name: `${node.tagName.toLowerCase()} "${(node.textContent ?? '').trim().slice(0, 30)}"`,
            height: (node as HTMLElement).offsetHeight,
            width: (node as HTMLElement).offsetWidth,
            field: node.tagName === 'SELECT',
            text: parseFloat(getComputedStyle(node).fontSize),
          })),
      )
    expect(controls.length).toBeGreaterThan(8)
    expect(controls.filter((control) => Math.min(control.height, control.width) < 44)).toEqual([])
    if ((viewport?.width ?? 0) < 640) expect(controls.filter((control) => control.field && control.text < 16)).toEqual([])
  })
})

test('a term opens its definition from the keyboard, inside the screen, and closes on Escape', async ({ page, viewport }) => {
  await page.goto('/')
  const width = viewport?.width ?? 0
  for (const name of ['α', 'τ', 'P0']) {
    const term = page.getByRole('main').getByRole('button', { name, exact: true }).first()
    await term.focus()
    await page.keyboard.press('Enter')
    await expect(term).toHaveAttribute('aria-expanded', 'true')
    const definition = term.locator('xpath=following-sibling::*[@role="status"]/*')
    const [box, line] = await Promise.all([definition.boundingBox(), term.boundingBox()])
    expect(box?.x).toBeGreaterThanOrEqual(0)
    expect((box?.x ?? width) + (box?.width ?? width)).toBeLessThanOrEqual(width)
    // Under the term, not over it.
    expect(box?.y).toBeGreaterThan((line?.y ?? 0) + (line?.height ?? 0) / 2)
    await page.keyboard.press('Escape')
    await expect(definition).toHaveCount(0)
    await expect(term).toBeFocused()
  }
})

test('the numbers beside the pinned drawing go straight to their step', async ({ page, viewport, reducedMotion }) => {
  test.skip((viewport?.width ?? 0) < 768 || reducedMotion === 'reduce')
  await page.goto('/#how-it-works')
  const numbers = page.getByRole('list', { name: 'Go to step' }).getByRole('button')
  for (const index of [2, 0, 3]) {
    await numbers.nth(index).click()
    await expect(numbers.nth(index)).toHaveAttribute('aria-current', 'step')
    await expect(page.locator(`#how-it-works li[data-step="${index}"] h3`)).toBeInViewport()
  }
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
