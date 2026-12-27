import { render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadConsolePage, loadReportPage, loadTeamPage } from '@/console'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import { routes } from './router'

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <MotionPreferenceProvider>
      <RouterProvider router={router} />
    </MotionPreferenceProvider>,
  )
}

// Each of these pages is its own chunk. The first import compiles it, which on a busy machine takes
// longer than a test waits.
beforeAll(() => Promise.all([loadConsolePage(), loadReportPage(), loadTeamPage()]), 120_000)

beforeEach(() => {
  // ScrollRestoration scrolls the window, which jsdom does not implement.
  vi.stubGlobal('scrollTo', vi.fn())
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  // jsdom has no observers; the landing's hero flow uses them once motion is on.
  class Observer {
    observe = vi.fn()
    disconnect = vi.fn()
    unobserve = vi.fn()
  }
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal('ResizeObserver', Observer)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  // The console checks the API first; here it never answers.
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
})

describe('routes', () => {
  it('renders the landing page at /', () => {
    renderAt('/')
    expect(screen.getByRole('heading', { level: 1, name: 'The calls for help, found in the flood.' })).toBeDefined()
    const hero = within(screen.getByRole('main'))
    expect(hero.getByRole('link', { name: 'Open live console' }).getAttribute('href')).toBe('/console')
    // The only status there: scripts and screen readers find the server's state by its role.
    expect(hero.getByRole('status').textContent).toMatch(/demo/i)
    expect(screen.getByRole('link', { name: 'Siaga home' }).getAttribute('href')).toBe('/')
  })

  it('shows a loading status, then the lazily loaded console at /console', async () => {
    renderAt('/console')
    expect(screen.getByRole('status').textContent).toBe('Loading…')
    expect(await screen.findByRole('heading', { level: 1, name: 'Operations console' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Siaga home' }).getAttribute('href')).toBe('/')
    expect(await screen.findByRole('heading', { name: 'Connecting to the demo server' })).toBeDefined()
  })

  it('renders the page behind a report link', async () => {
    renderAt('/report/01a2456e-0000-7000-8000-000000000002')
    expect(await screen.findByRole('heading', { level: 1, name: 'Send a report' })).toBeDefined()
  })

  it("renders the page behind a team's link", async () => {
    renderAt('/team/01a2456e-0000-7000-8000-000000000003')
    expect(await screen.findByRole('heading', { level: 1, name: 'Team page' })).toBeDefined()
  })

  it('renders the not-found page for unknown paths', () => {
    renderAt('/no-such-page')
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeDefined()
  })
})
