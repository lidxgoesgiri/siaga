import { render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import sample from '@fixtures/data/hero-sample.json'
import { LandingPage } from './LandingPage'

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
  })

  it('shows the footer as a page landmark outside main from the first render', () => {
    stubBrowser(false)
    renderLanding()
    expect(screen.getByRole('contentinfo').closest('main')).toBeNull()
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

  it('links the demo video next to the console', async () => {
    stubBrowser(false)
    renderLanding()
    const video = await screen.findByRole('link', { name: 'Watch the demo video' })
    expect(video.getAttribute('href')).toBe('https://youtu.be/amLYY-qzO-o')
  })

  it('has no pause buttons: motion follows the system reduced-motion setting', async () => {
    stubBrowser(false)
    renderLanding()
    await screen.findByText('Scanned')
    expect(screen.queryByRole('button', { name: /pause|play/i })).toBeNull()
  })
})
