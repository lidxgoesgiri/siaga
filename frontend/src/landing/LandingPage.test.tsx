import { render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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

beforeEach(() => {
  window.localStorage.clear()
})

describe('LandingPage', () => {
  it('puts the title and the console link on the first screen', async () => {
    stubBrowser(false)
    renderLanding()
    expect(screen.getByRole('heading', { level: 1, name: 'The calls for help, found in the flood.' })).toBeDefined()
    const link = await screen.findByRole('link', { name: 'Open live console' })
    await vi.waitFor(() => expect(link.getAttribute('href')).toBe(`/console?event=${sample.event}`))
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

  it('shows the hero in its final state for reduced motion, without a pause button', async () => {
    stubBrowser(true)
    renderLanding()
    const counters = await screen.findByText('Scanned')
    const list = counters.closest('dl') as HTMLElement
    expect(within(list).getByText(String(sample.messages.length))).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Pause motion/ })).toBeNull()
  })

  it('has a global Pause motion toggle that is remembered', async () => {
    stubBrowser(false)
    renderLanding()
    const toggle = screen.getByRole('button', { name: 'Pause motion' })
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    toggle.click()
    const pressed = await screen.findByRole('button', { name: 'Play motion' })
    expect(pressed.getAttribute('aria-pressed')).toBe('true')
    expect(window.localStorage.getItem('siaga:motion-paused')).toBe('true')
  })
})
