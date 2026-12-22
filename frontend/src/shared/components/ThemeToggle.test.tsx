import { fireEvent, render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemeProvider } from '@/shared/theme/theme'
import { ThemeToggle } from './ThemeToggle'

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }))
})

describe('ThemeToggle', () => {
  it('says what a press does, and does it', () => {
    localStorage.setItem('siaga:theme', 'dark')
    render(<ThemeToggle />, { wrapper: ThemeProvider })
    const button = screen.getByRole('button', { name: 'Switch to light mode' })
    expect(button.title).toBe('Switch to light mode')

    fireEvent.click(button)
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(screen.getByRole('button', { name: 'Switch to dark mode' })).toBe(button)
    expect(button.title).toBe('Switch to dark mode')

    fireEvent.click(button)
    expect(document.documentElement.classList.contains('dark')).toBe(true)
  })

  it('is large enough to touch', () => {
    render(<ThemeToggle />)
    expect(screen.getByRole('button').className.split(' ')).toEqual(
      expect.arrayContaining(['size-9', 'pointer-coarse:size-11']),
    )
  })
})
