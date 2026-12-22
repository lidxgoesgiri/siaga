/* oxlint-disable react/only-export-components -- the constants and the hook stay beside the provider; editing this file reloads the page instead of hot-updating it */
import { createContext, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { useMediaQuery } from '@/shared/hooks/use-media-query'

/*
  The page follows the system's color scheme until the visitor picks a theme. The script in
  index.html does the same before the first paint, so it repeats the key, the colors and the order
  of the two sources. theme.test.tsx runs both and compares them.
*/

export type Theme = 'light' | 'dark'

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
  const [picked, setPicked] = useState(savedTheme)
  const systemDark = useMediaQuery('(prefers-color-scheme: dark)')
  const theme = picked ?? (systemDark ? 'dark' : 'light')

  // A layout effect: it runs before every useEffect on the page, so those read the new colors.
  useLayoutEffect(() => showTheme(theme), [theme])

  const value = useMemo<ThemeState>(() => {
    const setTheme = (next: Theme) => {
      setPicked(next)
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
