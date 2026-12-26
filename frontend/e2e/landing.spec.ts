import { expect, test, type Locator, type Page } from '@playwright/test'
import { expectNoSeriousA11yIssues, POINTERS, undersized } from './helpers'

/** The page's `scroll-padding-top`: where a section starts, just below the 57px header. */
const SECTION_TOP = 72

const topOf = (page: Page, selector: string) =>
  page.locator(selector).evaluate((element) => Math.round(element.getBoundingClientRect().top))

/** Opens the landing page and scrolls it at once, before the sections below the hero are there. */
async function openAndScroll(page: Page, top: number, address = '/') {
  await page.goto(address)
  await page.getByRole('heading', { level: 1 }).waitFor()
  await page.evaluate((y) => window.scrollTo({ top: y, behavior: 'instant' }), top)
}

/** A link of the header, which on a small screen is in a menu. */
async function headerLink(page: Page, name: string) {
  const nav = page.getByRole('navigation', { name: 'Main' })
  const link = nav.getByRole('link', { name })
  const menu = nav.getByRole('button', { name: 'Open navigation menu' })
  // One of the two shows, but only once the page is drawn.
  await expect(link.or(menu)).toBeVisible()
  if (await menu.isVisible()) await menu.click()
  return link
}

test('the first click on a section link lands on that section', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('#evidence')).toHaveCount(0)
  await (await headerLink(page, 'Evidence')).click()
  await expect(page.locator('#evidence')).toHaveCount(1)
  // The result files above it are in, so the page no longer grows.
  await page.waitForLoadState('networkidle')
  await expect.poll(() => topOf(page, '#evidence')).toBe(SECTION_TOP)
})

test('a link pressed right after the page grew lands on its section', async ({ page }) => {
  // The address asks for the sections at once, so an idle network means their result files are in.
  await page.goto('/#problem')
  await expect(page.locator('#evidence')).toBeAttached()
  await page.waitForLoadState('networkidle')
  await (await headerLink(page, 'Evidence')).hover()
  // Stands in for sections that fill in at the last moment: Lenis, which measures the page 250 ms
  // after a change, has only seen it one screen high when the button goes down.
  await page.addStyleTag({ content: 'main:not([data-filled]) { height: 100vh; overflow: hidden }' })
  await page.waitForTimeout(500)
  await page.evaluate(() => {
    const fill = () => document.querySelector('main')?.setAttribute('data-filled', '')
    window.addEventListener('pointerdown', fill, { once: true })
  })
  await page.mouse.down()
  // Two frames, so the page has reported its new height before the click.
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.mouse.up()
  await expect.poll(() => topOf(page, '#evidence')).toBe(SECTION_TOP)
})

test('every section comes onto an untouched page, for find-in-page and screen readers', async ({ page }) => {
  await page.goto('/')
  // The last of them: they come in one at a time.
  await expect(page.locator('#architecture')).toBeAttached({ timeout: 15_000 })
})

/** Waits until the sections and their results are in, so the page has its final length. */
async function complete(page: Page) {
  await expect(page.locator('#architecture')).toBeAttached({ timeout: 15_000 })
  await expect(page.locator('main')).not.toHaveClass(/min-h/, { timeout: 15_000 })
}

test('the page names no file, commit or command', async ({ page, viewport, reducedMotion }) => {
  test.skip(viewport?.width !== 1440 || reducedMotion === 'reduce', 'the words are the same at every width')
  await openAndScroll(page, 100)
  await complete(page)
  const words = (await page.locator('main, footer').allTextContents()).join(' ')
  expect(words).not.toMatch(/\S+\.(json|md|txt)\b|\bcommit [0-9a-f]{7}|\boha\b|siaga-eval|Linux \d|\bP0\b/)
})

test('a page scrolled down before its sections are there does not end up at the footer', async ({ page }) => {
  // Holds the sections back until the scroll is over, as a slow connection does for a few quick flicks.
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/assets/Sections-*.js', async (route) => {
    await held
    await route.continue()
  })
  await openAndScroll(page, 9000)
  release()
  await complete(page)
  await expect(page.getByRole('contentinfo')).not.toBeInViewport()
})

// The address still names a section after a link to it was followed.
for (const address of ['/', '/#evidence']) {
  test(`a reload and Back return to the same place on ${address}`, async ({ page }) => {
    await openAndScroll(page, 100, address)
    await complete(page)
    // Any key ends the jump to the address, which repeats while the page grows.
    await page.keyboard.press('Shift')
    await page.locator('#architecture').evaluate((element) => element.scrollIntoView({ behavior: 'instant' }))
    await expect.poll(() => topOf(page, '#architecture')).toBe(SECTION_TOP)

    // The scroll position and not what is there: a web font that comes too late for one visit is
    // used on the next (font-display: optional), which moves this section by up to 376px. Chrome
    // already puts that font in as it leaves the page, and moves the position along with the text
    // by up to 125px, so what counts is the position it left with.
    await page.evaluate(() => addEventListener('pagehide', () => sessionStorage.setItem('left', String(window.scrollY))))
    const moved = () => page.evaluate(() => Math.abs(window.scrollY - Number(sessionStorage.getItem('left'))))

    await page.reload()
    await complete(page)
    await expect.poll(moved).toBeLessThan(50)

    await page.evaluate(() => sessionStorage.setItem('left', String(window.scrollY)))
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Open live console' }).first().click()
    await expect(page).toHaveURL(/\/console$/)
    await page.goBack()
    await complete(page)
    await expect.poll(moved).toBeLessThan(50)
  })
}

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

test('section titles light up word by word as they come in, and are plain text under reduced motion', async ({ page, reducedMotion }) => {
  await page.goto('/#problem')
  await expect(page.locator('#architecture')).toBeAttached()
  await page.waitForLoadState('networkidle')
  // A turn of the wheel ends the jump to the address, which repeats while the page grows.
  await page.mouse.wheel(0, 1)
  /** The opacity of each word while the top of the title stands at that share of the screen height. */
  const wordsAt = (title: Locator, share: number) =>
    title.evaluate(async (title, share) => {
      window.scrollBy(0, title.getBoundingClientRect().top - window.innerHeight * share)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return [...title.children].map((word) => Number(getComputedStyle(word).opacity))
    }, share)
  const titles = await page.locator('main h2').all()
  expect(titles.length).toBeGreaterThan(6)
  for (const title of titles) {
    await expect.poll(async () => new Set(await wordsAt(title, 0.7))).toEqual(new Set([1]))
    // 52% ink keeps 3:1 in both themes, because a page can stop anywhere.
    const dim = reducedMotion === 'reduce' ? 1 : 0.52
    await expect.poll(async () => new Set(await wordsAt(title, 0.95))).toEqual(new Set([dim]))
    if (reducedMotion === 'reduce') continue
    await expect.poll(async () => (await wordsAt(title, 0.85))[0]).toBe(1)
    expect((await wordsAt(title, 0.85)).at(-1)).toBeLessThan(1)
  }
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

for (const { pointer, min, use } of POINTERS) {
  test.describe(`with ${pointer}`, () => {
    test.use(use)

    test(`controls are at least ${min}px each way, and fields do not zoom a phone`, async ({ page }) => {
      await page.goto('/#evidence')
      await expect(page.getByRole('combobox', { name: 'Event' })).toBeVisible()
      await page.waitForLoadState('networkidle')
      // A panel grows to its full size as it scrolls into view, so measure from the end of the page,
      // with all of them in. Any key ends the jump to the address, which repeats while the page grows.
      await page.keyboard.press('Shift')
      await page.getByRole('contentinfo').evaluate((footer) => footer.scrollIntoView({ behavior: 'instant' }))
      await expect.poll(() => undersized(page, { min })).toEqual([])
    })
  })
}

test('a term opens its definition from the keyboard, inside the screen, and closes on Escape', async ({ page, viewport }) => {
  await page.goto('/')
  const width = viewport?.width ?? 0
  for (const name of ['urgent', 'τ', 'α']) {
    const term = page.getByRole('main').getByRole('button', { name, exact: true }).first()
    await term.focus()
    await page.keyboard.press('Enter')
    await expect(term).toHaveAttribute('aria-expanded', 'true')
    const definition = term.locator('xpath=following-sibling::*[@aria-live]/*')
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
