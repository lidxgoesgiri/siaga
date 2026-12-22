import { act, renderHook } from '@testing-library/react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { useLayoutEffect } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { THEME_COLOR, THEME_STORAGE_KEY, ThemeProvider, useTheme } from './theme'

const root = document.documentElement
const themeColor = () => document.querySelector('meta[name="theme-color"]')?.getAttribute('content')

/** Replaces window.matchMedia with a system theme that the test can change. */
function mockSystem(initiallyDark: boolean) {
  let dark = initiallyDark
  const listeners = new Set<() => void>()
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === '(prefers-color-scheme: dark)' && dark
    },
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }))
  return {
    setDark(next: boolean) {
      dark = next
      for (const listener of listeners) listener()
    },
  }
}

const renderTheme = () => renderHook(() => useTheme(), { wrapper: ThemeProvider })

beforeEach(() => {
  localStorage.clear()
  root.className = ''
  document.head.innerHTML = '<meta name="theme-color" content="" />'
})

describe('ThemeProvider', () => {
  it('follows the system, including changes while the page is open, until a theme is picked', () => {
    const system = mockSystem(true)
    const { result } = renderTheme()
    expect(result.current.theme).toBe('dark')

    act(() => system.setDark(false))
    expect(result.current.theme).toBe('light')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()

    act(() => result.current.setTheme('light'))
    act(() => system.setDark(true))
    expect(result.current.theme).toBe('light')
  })

  it('notices when the system changes while the page is still starting', () => {
    const system = mockSystem(false)
    const { result } = renderHook(
      () => {
        // After the first render and before the provider listens to the system.
        useLayoutEffect(() => system.setDark(true), [])
        return useTheme()
      },
      { wrapper: ThemeProvider },
    )
    expect(result.current.theme).toBe('dark')
    expect(root.classList.contains('dark')).toBe(true)
  })

  it.each([
    ['light', true, 'light'],
    ['dark', false, 'dark'],
    ['blue', true, 'dark'],
  ])('starts from a saved %s (system dark: %s) in %s', (saved, systemDark, expected) => {
    localStorage.setItem(THEME_STORAGE_KEY, saved)
    mockSystem(systemDark)
    expect(renderTheme().result.current.theme).toBe(expected)
  })

  it('puts the theme on the page and saves it on a toggle', () => {
    mockSystem(true)
    const { result } = renderTheme()
    expect(root.classList.contains('dark')).toBe(true)
    expect(themeColor()).toBe(THEME_COLOR.dark)

    act(() => result.current.toggleTheme())
    expect(root.classList.contains('dark')).toBe(false)
    expect(themeColor()).toBe(THEME_COLOR.light)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light')

    act(() => result.current.toggleTheme())
    expect(root.classList.contains('dark')).toBe(true)
    expect(themeColor()).toBe(THEME_COLOR.dark)
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
  })

  it('turns transitions off for two frames on a change, and not on a load', () => {
    const frames: (() => void)[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: () => void) => frames.push(callback))
    const nextFrame = () => frames.splice(0).forEach((callback) => callback())
    // index.html has already put the class there.
    root.className = 'dark'
    mockSystem(true)

    const { result } = renderTheme()
    expect(root.className).toBe('dark')

    act(() => result.current.toggleTheme())
    nextFrame()
    expect(root.className).toBe('theme-switching')
    nextFrame()
    expect(root.className).toBe('')
  })

  it('still switches where the browser blocks storage', () => {
    const blocked = () => {
      throw new DOMException('Access is denied for this document.', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    mockSystem(true)
    const { result } = renderTheme()
    expect(result.current.theme).toBe('dark')
    act(() => result.current.toggleTheme())
    expect(result.current.theme).toBe('light')
  })
})

describe('the theme script in index.html', () => {
  const file = (name: string) => readFileSync(path.join(import.meta.dirname, '../../..', name), 'utf8')
  const html = file('index.html')
  const script = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? ''

  const page = () => ({ dark: root.classList.contains('dark'), color: themeColor() })

  it.each([true, false].flatMap((systemDark) => [null, 'light', 'dark', 'blue'].map((saved) => ({ systemDark, saved }))))(
    'picks what the provider picks: %o',
    ({ systemDark, saved }) => {
      if (saved !== null) localStorage.setItem(THEME_STORAGE_KEY, saved)
      mockSystem(systemDark)
      new Function(script)()
      const beforeReact = page()
      expect(beforeReact.color).not.toBe('')

      renderTheme()
      expect(page()).toEqual(beforeReact)
    },
  )

  it('follows the system where the browser blocks storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Access is denied for this document.', 'SecurityError')
    })
    mockSystem(true)
    new Function(script)()
    expect(page()).toEqual({ dark: true, color: THEME_COLOR.dark })
  })

  it('runs after the tag it changes and before anything that paints', () => {
    const at = html.indexOf('<script>')
    expect(html.indexOf('name="theme-color"')).toBeLessThan(at)
    expect(at).toBeLessThan(html.indexOf('</head>'))
  })

  it('is let through by the content security policy, which names its hash', () => {
    const { headers } = JSON.parse(file('../vercel.json')) as {
      headers: { headers: { key: string; value: string }[] }[]
    }
    const policy = headers.flatMap((rule) => rule.headers).find(({ key }) => key === 'Content-Security-Policy')?.value
    const hash = createHash('sha256').update(script).digest('base64')
    expect(policy).toContain(`script-src 'self' 'sha256-${hash}';`)
  })
})
