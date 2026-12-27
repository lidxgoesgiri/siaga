import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import sample from '@fixtures/data/hero-sample.json'
import { LandingPage } from './LandingPage'

// The glyphs are WebGL; what matters here is where on the page they are drawn.
vi.mock('./backdrop/GlyphBackdrop', () => ({ default: () => <div data-testid="glyphs" /> }))

// One section that counts how often it is drawn.
const drawn = vi.hoisted(() => vi.fn())
vi.mock('./sections/Protocol', () => ({
  Protocol: () => {
    drawn()
    return null
  },
}))

// The sections are their own chunk. The first import compiles it, which on a busy machine takes longer
// than a test waits.
beforeAll(() => import('./sections/Sections'), 120_000)

afterEach(async () => {
  window.history.replaceState(null, '', '/')
  // jsdom sends hashchange a tick after the click; let it pass before the next page is up.
  await new Promise((resolve) => setTimeout(resolve))
})

function stubBrowser(reduced: boolean) {
  vi.stubGlobal('scrollTo', vi.fn())
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      media: query,
      matches: query.includes('reduce') ? reduced : false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
  class Observer {
    observe = vi.fn()
    disconnect = vi.fn()
    unobserve = vi.fn()
  }
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal('ResizeObserver', Observer)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.endsWith('/data/hero-sample.json')
        ? new Response(JSON.stringify(sample), { status: 200 })
        : new Response('{}', { status: 503 }),
    ),
  )
}

function renderLanding() {
  const router = createMemoryRouter([{ path: '/', Component: LandingPage }], { initialEntries: ['/'] })
  render(
    <MotionPreferenceProvider>
      <RouterProvider router={router} />
    </MotionPreferenceProvider>,
  )
}

describe('LandingPage', () => {
  it('puts the title and the console link on the first screen', async () => {
    stubBrowser(false)
    renderLanding()
    expect(screen.getByRole('heading', { level: 1, name: 'The calls for help, found in the flood.' })).toBeDefined()
    // The footer links the console too, so ask for the one in the hero.
    const link = within(screen.getByRole('main')).getByRole('link', { name: 'Open live console' })
    expect(link.getAttribute('href')).toBe('/console')
    const own = screen.getByRole('link', { name: 'sort messages of your own' })
    expect(own.getAttribute('href')).toBe('/console?event=own_messages')
  })

  it('shows the footer as a page landmark outside main from the first render', () => {
    stubBrowser(false)
    renderLanding()
    expect(screen.getByRole('contentinfo').closest('main')).toBeNull()
  })

  it('jumps to a section on the first click, before the sections are on the page', async () => {
    stubBrowser(true)
    const scrolled = vi.fn()
    // jsdom does not implement scrollIntoView.
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled(this.id)
    }
    renderLanding()
    expect(document.getElementById('guarantee')).toBeNull()
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Guarantee' }))
    // Drawing every section can take longer than the default wait.
    await waitFor(() => expect(scrolled).toHaveBeenCalledWith('guarantee'), { timeout: 8000 })
    expect(document.getElementById('guarantee')).not.toBeNull()
  }, 10_000)

  it('loads the sections for a link in the footer too', async () => {
    stubBrowser(true)
    renderLanding()
    expect(document.getElementById('evidence')).toBeNull()
    fireEvent.click(within(screen.getByRole('contentinfo')).getByRole('link', { name: 'Evidence' }))
    await waitFor(() => expect(document.getElementById('evidence')).not.toBeNull(), { timeout: 8000 })
    expect(window.location.hash).toBe('#evidence')
  }, 10_000)

  it('draws a section once: not again when the last one is in, nor at the first scroll', async () => {
    stubBrowser(false)
    drawn.mockClear()
    renderLanding()
    await waitFor(() => expect(document.getElementById('architecture')).not.toBeNull(), { timeout: 8000 })
    // The page takes note that the last one is in.
    await act(async () => {})
    fireEvent.wheel(window)
    expect(drawn).toHaveBeenCalledTimes(1)
  }, 10_000)

  it('draws the glyph backdrop behind the problem section only', async () => {
    stubBrowser(false)
    renderLanding()
    fireEvent.wheel(window)
    await waitFor(() => expect(document.getElementById('problem')).not.toBeNull(), { timeout: 8000 })
    fireEvent.pointerMove(window)
    const glyphs = await screen.findAllByTestId('glyphs')
    expect(glyphs.map((node) => node.closest('section')?.id)).toEqual(['problem'])
  }, 10_000)

  it('keeps the post strip, the event list and the tables usable by keyboard and touch', async () => {
    stubBrowser(false)
    renderLanding()
    fireEvent.wheel(window)
    // Focus pauses the strip (landing.css), so it has to be able to take focus.
    const strip = await screen.findByRole('group', { name: `Real posts from ${sample.event_name}` }, { timeout: 8000 })
    expect(strip.tabIndex).toBe(0)
    expect(strip.getAttribute('aria-roledescription')).toBe('marquee')

    // 16px text below 640px, so iOS does not zoom the page when the list opens.
    const list = await screen.findByRole('combobox', { name: 'Event' }, { timeout: 8000 })
    expect(list.getAttribute('name')).toBe('event')
    expect(list.className.split(' ')).toEqual(expect.arrayContaining(['text-base', 'sm:text-sm', 'pointer-coarse:min-h-11']))

    const problem = within(document.getElementById('problem') as HTMLElement)
    const toggle = problem.getByRole('button', { name: 'View as table' })
    expect(toggle.className).toContain('pointer-coarse:min-h-11')
    fireEvent.click(toggle)
    expect(problem.getByRole('region', { name: /^Labeled tweets per hour/ }).tabIndex).toBe(0)
    expect(problem.getAllByRole('cell')[0].textContent).toMatch(/^[A-Z][a-z]{2} \d{1,2}, \d{2}:00$/)
  }, 10_000)

  it('uses no symbol or short name on the first screen, and says there what urgent means', async () => {
    stubBrowser(false)
    renderLanding()
    const hero = screen.getByRole('region', { name: 'The calls for help, found in the flood.' })
    const term = await within(hero).findByRole('button', { name: 'urgent' })
    // The guarantee section brings in α and τ, with their meaning.
    expect(hero.textContent).not.toMatch(/[ατ]|P0/)
    fireEvent.click(term)
    expect(term.getAttribute('aria-expanded')).toBe('true')
  })

  it('opens the hero with posts already counted, not at zero', async () => {
    stubBrowser(false)
    renderLanding()
    const scanned = await screen.findByText('Scanned')
    expect(Number(scanned.nextElementSibling?.textContent)).toBeGreaterThan(0)
  })

  it('gives screen readers the final hero numbers, read from the sample', async () => {
    stubBrowser(true)
    renderLanding()
    const figure = await screen.findByText(/real posts from/)
    const passed = sample.messages.filter((m) => m.passed).length
    const missed = sample.messages.filter((m) => m.is_p0 && !m.passed).length
    expect(figure.textContent).toContain(`${sample.messages.length} posts scanned`)
    expect(figure.textContent).toContain(`${passed} read by people`)
    expect(figure.textContent).toContain(`${missed} of`)
  })

  it('shows the hero in its final state for reduced motion', async () => {
    stubBrowser(true)
    renderLanding()
    const counters = await screen.findByText('Scanned')
    const list = counters.closest('dl') as HTMLElement
    expect(within(list).getByText(String(sample.messages.length))).toBeDefined()
  })

  it('says when the live server answers 503 and links the recorded run', async () => {
    // stubBrowser answers /healthz with 503, as a suspended host does.
    stubBrowser(false)
    renderLanding()
    expect(await screen.findByText('The live server is unavailable right now.')).toBeDefined()
    const link = screen.getByRole('link', { name: 'Watch a recorded run' })
    expect(link.getAttribute('href')).toBe('/console?source=recorded')
  })

  it("offers the tour, the demo video and a list of the visitor's own next to the console", async () => {
    stubBrowser(false)
    renderLanding()
    const tour = await screen.findByRole('link', { name: 'Take the tour' })
    expect(tour.getAttribute('href')).toBe('/console?source=recorded')
    expect(screen.getByRole('link', { name: 'watch the demo video' }).getAttribute('href')).toBe('https://youtu.be/amLYY-qzO-o')
    expect(screen.getByRole('link', { name: 'sort messages of your own' }).getAttribute('href')).toBe('/console?event=own_messages')
  })

  it('has no pause buttons: motion follows the system reduced-motion setting', async () => {
    stubBrowser(false)
    renderLanding()
    await screen.findByText('Scanned')
    expect(screen.queryByRole('button', { name: /pause|play/i })).toBeNull()
  })
})
