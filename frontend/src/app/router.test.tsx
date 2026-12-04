import { render, screen } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { routes } from './router'

function renderAt(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(<RouterProvider router={router} />)
}

beforeEach(() => {
  // ScrollRestoration scrolls the window, which jsdom does not implement.
  vi.stubGlobal('scrollTo', vi.fn())
})

describe('routes', () => {
  it('renders the landing page at /', () => {
    renderAt('/')
    expect(screen.getByRole('heading', { level: 1, name: 'The calls for help, found in the flood.' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Open live console' }).getAttribute('href')).toBe('/console')
  })

  it('shows a loading status, then the lazily loaded console at /console', async () => {
    renderAt('/console')
    expect(screen.getByRole('status').textContent).toBe('Loading')
    expect(await screen.findByRole('heading', { level: 1, name: 'Operations console' })).toBeDefined()
    expect(screen.getByRole('link', { name: 'Back to home' }).getAttribute('href')).toBe('/')
  })

  it('renders the not-found page for unknown paths', () => {
    renderAt('/no-such-page')
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeDefined()
  })
})
