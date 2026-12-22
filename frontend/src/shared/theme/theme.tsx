/* oxlint-disable react/only-export-components -- the constants and the hook stay beside the provider; editing this file reloads the page instead of hot-updating it */
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'

/*
  The page follows the system's color scheme until the visitor picks a theme. The script in
  index.html does the same before the first paint, so it repeats the key, the colors and the order
  of the two sources. theme.test.tsx runs both and compares them.
*/

export type Theme = 'light' | 'dark'

const DARK_QUERY = '(prefers-color-scheme: dark)'

export const THEME_STORAGE_KEY = 'siaga:theme'

/** The browser's own bars around the page take its background, --canvas. */
export const THEME_COLOR: Record<Theme, string> = { dark: '#0B0D10', light: '#F4F6F8' }

export interface ThemeState {
  theme: Theme
  /** Picks a theme and keeps it in the browser. */
  setTheme: (next: Theme) => void
  toggleTheme: () => void
}

// The default serves a component that a test renders on its own.
const ThemeContext = createContext<ThemeState>({ theme: 'dark', setTheme: () => {}, toggleTheme: () => {} })

function savedTheme(): Theme | null {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    return saved === 'light' || saved === 'dark' ? saved : null
  } catch {
    // The browser blocks storage, so there is no choice to restore.
    return null
  }
}

const systemTheme = (): Theme => (window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light')

function showTheme(theme: Theme) {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[theme])
  const root = document.documentElement
  if (root.classList.contains('dark') === (theme === 'dark')) return
  root.classList.add('theme-switching')
  root.classList.toggle('dark', theme === 'dark')
  // Reading a size applies the new colors now, while the class keeps every transition off.
  void root.offsetHeight
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-switching')))
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [{ theme, picked }, setState] = useState(() => {
    const saved = savedTheme()
    return { theme: saved ?? systemTheme(), picked: saved !== null }
  })

  // The script in index.html has done this, unless the browser refused to run it.
  useLayoutEffect(() => showTheme(theme), [theme])

  // On a change the page comes before React: a component that reads a token gets the new color.
  useEffect(() => {
    if (picked) return
    const system = window.matchMedia(DARK_QUERY)
    const follow = () => {
      const next = systemTheme()
      showTheme(next)
      setState((now) => (now.theme === next ? now : { theme: next, picked: false }))
    }
    system.addEventListener('change', follow)
    // The system may have changed since the first render, which takes a while on a slow phone.
    follow()
    return () => system.removeEventListener('change', follow)
  }, [picked])

  const value = useMemo<ThemeState>(() => {
    const setTheme = (next: Theme) => {
      showTheme(next)
      setState({ theme: next, picked: true })
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next)
      } catch {
        // The browser blocks storage: the choice lasts until the page is closed.
      }
    }
    return { theme, setTheme, toggleTheme: () => setTheme(theme === 'dark' ? 'light' : 'dark') }
  }, [theme])

  return <ThemeContext value={value}>{children}</ThemeContext>
}

/** The theme on screen, and how to change it. */
export function useTheme(): ThemeState {
  return useContext(ThemeContext)
}
