import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import ConsolePage from './ConsolePage'

// The map needs WebGL, which jsdom does not have.
vi.mock('./map/MapPanel', () => ({ MapPanel: () => null }))

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: true,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      url.endsWith('recorded-run.ndjson') ? new Response(mockRunText) : new Response('', { status: 503 }),
    ),
  )
})

const page = () =>
  render(
    <MotionPreferenceProvider>
      <MemoryRouter initialEntries={['/console?source=recorded']}>
        <ConsolePage />
      </MemoryRouter>
    </MotionPreferenceProvider>,
  )

describe('ConsolePage', () => {
  it('starts with a link past the header, and gives the page title back', async () => {
    document.title = 'Siaga'
    const { unmount } = page()
    const skip = screen.getByRole('link', { name: 'Skip to console' })
    expect(skip).toBe(screen.getAllByRole('link')[0])
    expect(document.querySelector(skip.getAttribute('href') as string)).toBe(screen.getByRole('main'))
    expect(document.title).toBe('Console · Siaga')
    unmount()
    expect(document.title).toBe('Siaga')
  })

  it('offers the theme switch on the start screen and during a run', async () => {
    page()
    const header = within(screen.getByRole('banner'))
    expect(header.queryByRole('button', { name: 'Help and shortcuts' })).toBeNull()
    expect(header.getByRole('button', { name: 'Switch to light mode' })).toBeDefined()
    await header.findByRole('button', { name: 'Help and shortcuts' })
    expect(header.getByRole('button', { name: 'Switch to light mode' })).toBeDefined()
  })

  it('names the recorded run once in the header', async () => {
    page()
    const header = screen.getByRole('banner')
    await waitFor(() => expect(within(header).getAllByText(/recorded run/i)).toHaveLength(1))
  })

  it('gives the focus to the console when the tour ends', async () => {
    page()
    fireEvent.click(await screen.findByRole('button', { name: 'End tour' }))
    expect(screen.queryByRole('region', { name: 'Guided tour' })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole('main'))
  })

  it('explains the shortcuts and symbols behind the help button', async () => {
    page()
    const help = await screen.findByRole('button', { name: 'Help and shortcuts' })
    expect(help.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(help)
    expect(help.getAttribute('aria-expanded')).toBe('true')
    const panel = screen.getByRole('region', { name: 'Help and shortcuts' })
    expect(panel.textContent).toContain('next card')
    // A recorded run takes actions too.
    expect(panel.textContent).toContain('acknowledge')
    expect(panel.textContent).toContain('τ')
    expect(panel.textContent).toContain('Requests for help lead the queue')
    // Escape closes it and gives the focus back.
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('region', { name: 'Help and shortcuts' })).toBeNull()
    expect(document.activeElement).toBe(help)
  })
})
