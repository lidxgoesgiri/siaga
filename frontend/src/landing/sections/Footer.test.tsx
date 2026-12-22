import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeToggle } from '@/shared/components/ThemeToggle'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import { ThemeProvider } from '@/shared/theme/theme'
import { LINKS } from '../links'
import { Footer } from './Footer'

let resized: () => void
let intersected: (entries: { isIntersecting: boolean }[]) => void

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
  class Observer {
    observe = vi.fn()
    disconnect = vi.fn()
  }
  vi.stubGlobal(
    'ResizeObserver',
    class extends Observer {
      constructor(callback: () => void) {
        super()
        resized = callback
      }
    },
  )
  vi.stubGlobal(
    'IntersectionObserver',
    class extends Observer {
      constructor(callback: typeof intersected) {
        super()
        intersected = callback
      }
    },
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
})

function renderFooter() {
  const router = createMemoryRouter([{ path: '/', element: <Footer /> }])
  return render(
    <ThemeProvider>
      <ThemeToggle />
      <MotionPreferenceProvider>
        <RouterProvider router={router} />
      </MotionPreferenceProvider>
    </ThemeProvider>,
  )
}

/** A canvas that records what is drawn, frames that run when the test says so, and a word box at `top`. */
function drawnFooter() {
  const context = {
    measureText: () => ({
      actualBoundingBoxLeft: 0,
      actualBoundingBoxRight: 1960,
      actualBoundingBoxAscent: 800,
      actualBoundingBoxDescent: 200,
    }),
    // The whole word box is ink, so every grid cell becomes a dot.
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    fillText: vi.fn(),
    fillStyle: '',
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D & null)
  Object.defineProperty(document, 'fonts', { configurable: true, value: { load: async () => [] } })
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback))
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const runFrames = () => {
    while (frames.length > 0) frames.shift()?.(0)
  }
  vi.stubGlobal('innerHeight', 800)
  const word = { top: 5000 }
  const rect = vi
    .spyOn(HTMLDivElement.prototype, 'getBoundingClientRect')
    .mockImplementation(() => new DOMRect(0, word.top - window.scrollY, 240, 120))
  const scrollTo = (y: number) => {
    vi.stubGlobal('scrollY', y)
    window.dispatchEvent(new Event('scroll'))
    runFrames()
  }
  return { context, word, rect, runFrames, scrollTo }
}

describe('Footer', () => {
  it('uses opaque bg-canvas, max-w-6xl inner grid, and one navigation landmark', () => {
    const { container } = renderFooter()
    const footer = screen.getByRole('contentinfo')
    expect(footer.className).toContain('bg-canvas')
    expect(container.querySelector('footer > div')?.className).toContain('max-w-6xl')
    expect(within(footer).getAllByRole('navigation')).toHaveLength(1)
  })

  it('caps halftone wordmark height at 120px and marks external links safely', () => {
    const { container } = renderFooter()
    const wordmark = container.querySelector('[data-testid="footer-wordmark"]')
    expect(wordmark?.className).toContain('max-h-[120px]')
    const repo = screen.getByRole('link', { name: /Repository/i })
    expect(repo.getAttribute('target')).toBe('_blank')
    expect(repo.getAttribute('rel')).toContain('noopener')
    expect(repo.className).toContain('pointer-coarse:min-h-11')
    expect(screen.getByRole('link', { name: 'Documentation' }).getAttribute('href')).toBe(LINKS.readme)
  })

  it('opens the pages of this site in the same tab', () => {
    renderFooter()
    for (const [name, href] of [
      ['Open live console', '/console'],
      ['How it works', '#how-it-works'],
      ['Guarantee', '#guarantee'],
      ['Evidence', '#evidence'],
      ['Agent guide', '/llms.txt'],
    ]) {
      const link = screen.getByRole('link', { name })
      expect(link.getAttribute('href')).toBe(href)
      expect(link.getAttribute('target')).toBeNull()
    }
  })

  it('draws the wordmark only near the screen, moves it without reading layout, and reads it again when the page grows', async () => {
    const { context, word, rect, runFrames, scrollTo } = drawnFooter()
    renderFooter()
    await act(async () => {})
    // Far below the screen: opening the page must not pay for it.
    expect(context.fillText).not.toHaveBeenCalled()
    expect(rect).not.toHaveBeenCalled()

    intersected([{ isIntersecting: true }])
    await act(async () => {})
    runFrames()
    expect(context.fillText).toHaveBeenCalledTimes(1)
    const reads = rect.mock.calls.length

    // Above the word nothing is drawn; once it has scrolled into view the dots are there.
    context.arc.mockClear()
    scrollTo(4000)
    expect(context.arc).not.toHaveBeenCalled()
    scrollTo(4400)
    expect(context.arc).toHaveBeenCalled()
    expect(rect.mock.calls.length).toBe(reads)

    // The sections load above the footer and push it down: the word is off screen again.
    word.top = 9000
    resized()
    runFrames()
    context.arc.mockClear()
    scrollTo(4400)
    expect(context.arc).not.toHaveBeenCalled()
  })

  it('repaints the wordmark in the color of a new theme, without sampling it again', async () => {
    document.head.innerHTML = '<style>:root { --ink-dim: #495360 } html.dark { --ink-dim: #9AA3AF }</style>'
    const { context, runFrames, scrollTo } = drawnFooter()
    renderFooter()
    intersected([{ isIntersecting: true }])
    await act(async () => {})
    runFrames()
    scrollTo(4400)
    expect(context.fillStyle).toBe('#495360')
    context.arc.mockClear()
    context.fillText.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }))
    expect(context.fillStyle).toBe('#9AA3AF')
    expect(context.arc).toHaveBeenCalled()
    expect(context.fillText).not.toHaveBeenCalled()
  })
})
