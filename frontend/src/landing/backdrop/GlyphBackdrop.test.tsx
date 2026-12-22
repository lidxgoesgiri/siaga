import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'
import { ThemeToggle } from '@/shared/components/ThemeToggle'
import { ThemeProvider } from '@/shared/theme/theme'
import GlyphBackdrop from './GlyphBackdrop'

// The glyphs need WebGL, which jsdom does not have.
vi.mock('../vendor/animate-ui/glyph', () => ({
  GlyphBackground: ({ glowColor, shapeColor }: { glowColor: string; shapeColor: string }) => (
    <p>{`${glowColor} ${shapeColor}`}</p>
  ),
}))

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
  document.documentElement.className = ''
  document.head.innerHTML = `<style>
    :root { --ink-dim: #495360; --emergency: #C43012 }
    html.dark { --ink-dim: #9AA3AF; --emergency: #FF5B3A }
  </style>`
})

it('takes the colors of a new theme', () => {
  render(
    <ThemeProvider>
      <ThemeToggle />
      <GlyphBackdrop />
    </ThemeProvider>,
  )
  expect(screen.getByText('#495360 #C43012')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }))
  expect(screen.getByText('#9AA3AF #FF5B3A')).toBeDefined()
})
