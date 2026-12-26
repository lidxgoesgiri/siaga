import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider } from '@/shared/theme/theme'
import { Nav } from './Nav'

let intersected: (entries: { target: Element; isIntersecting: boolean }[]) => void

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe = vi.fn()
      disconnect = vi.fn()
      constructor(callback: typeof intersected) {
        intersected = callback
      }
    },
  )
})

function renderNav(props: Partial<Parameters<typeof Nav>[0]> = {}) {
  const page = (
    <>
      <Nav consoleHref="/console" {...props} />
      <section id="guarantee" />
      <section id="evidence" />
    </>
  )
  render(<RouterProvider router={createMemoryRouter([{ path: '/', element: page }])} />, { wrapper: ThemeProvider })
}

const toggle = () => screen.getByRole('button', { name: /navigation menu/ })

describe('Nav', () => {
  it.each(['pointerOver', 'focus', 'click'] as const)('asks for the sections on %s of a section link', (event) => {
    const onIntent = vi.fn()
    renderNav({ onIntent })
    const link = screen.getByRole('link', { name: 'Guarantee' })
    expect(link.getAttribute('href')).toBe('#guarantee')
    expect(onIntent).not.toHaveBeenCalled()
    fireEvent[event](link)
    expect(onIntent).toHaveBeenCalled()
  })

  it('opens the phone menu, and closes it on Escape with the focus back on the button', () => {
    renderNav()
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(toggle().getAttribute('aria-controls')).toBe('mobile-nav')
    expect(document.getElementById('mobile-nav')?.hidden).toBe(true)

    fireEvent.click(toggle())
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    const menu = document.getElementById('mobile-nav') as HTMLElement
    expect(menu.hidden).toBe(false)
    expect(within(menu).getAllByRole('link').map((link) => link.textContent)).toEqual([
      'Agent',
      'How it works',
      'Guarantee',
      'Evidence',
      'Architecture',
    ])

    fireEvent.keyDown(within(menu).getByRole('link', { name: 'Evidence' }), { key: 'Escape' })
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle())
  })

  it.each([
    ['a section link is chosen', (menu: HTMLElement) => fireEvent.click(within(menu).getByRole('link', { name: 'Evidence' }))],
    ['the page is pressed', () => fireEvent.pointerDown(document.body)],
    ['the focus leaves the header', (menu: HTMLElement) => fireEvent.blur(within(menu).getByRole('link', { name: 'Architecture' }), { relatedTarget: document.body })],
  ])('closes the phone menu when %s', (_when, act) => {
    renderNav()
    fireEvent.click(toggle())
    act(document.getElementById('mobile-nav') as HTMLElement)
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
  })

  it('shows the console link at every width, as a secondary button', () => {
    renderNav()
    const link = screen.getByRole('link', { name: 'Open live console' })
    expect(link.getAttribute('href')).toBe('/console')
    const classes = link.className.split(' ')
    expect(classes).toEqual(expect.arrayContaining(['border-input', 'bg-surface', 'text-ink', 'pointer-coarse:min-h-11']))
    expect(classes).not.toContain('bg-signal')
    expect(classes).not.toContain('hidden')
  })

  it('switches the theme', () => {
    renderNav()
    const header = within(screen.getByRole('banner'))
    fireEvent.click(header.getByRole('button', { name: 'Switch to dark mode' }))
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    fireEvent.click(header.getByRole('button', { name: 'Switch to light mode' }))
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('marks the section on screen once the sections are there', () => {
    renderNav({ sectionsMounted: true })
    const link = screen.getByRole('link', { name: 'Evidence' })
    const evidence = document.getElementById('evidence') as Element
    expect(link.getAttribute('aria-current')).toBeNull()
    act(() => intersected([{ target: evidence, isIntersecting: true }]))
    expect(link.getAttribute('aria-current')).toBe('location')
    act(() => intersected([{ target: evidence, isIntersecting: false }]))
    expect(link.getAttribute('aria-current')).toBeNull()
  })
})
