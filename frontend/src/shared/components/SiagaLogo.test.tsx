import { readFileSync } from 'node:fs'
import path from 'node:path'
import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { BrandMark, SiagaLogo } from './SiagaLogo'

describe('SiagaLogo', () => {
  it('renders decorative S x tau SVG mark with CSS tokens', () => {
    const { container } = render(<BrandMark size={24} />)
    const svg = container.querySelector('svg')
    expect(svg?.getAttribute('aria-hidden')).toBe('true')
    expect(svg?.getAttribute('viewBox')).toBe('0 0 32 32')
    expect(svg?.innerHTML).toContain('var(--signal')
  })

  it('draws the mono mark in currentColor only', () => {
    const { container } = render(<BrandMark variant="mono" />)
    const html = container.querySelector('svg')?.innerHTML ?? ''
    expect(html).toContain('currentColor')
    expect(html).not.toMatch(/var\(--|#[0-9a-f]{6}/i)
  })

  it('renders untranslated lowercase wordmark alongside the mark', () => {
    render(<SiagaLogo size="md" />)
    const word = screen.getByText('siaga')
    expect(word.getAttribute('translate')).toBe('no')
  })

  it('omits wordmark when showWordmark is false', () => {
    render(<SiagaLogo showWordmark={false} />)
    expect(screen.queryByText('siaga')).toBeNull()
  })

  // The favicon and the Open Graph template cannot import the component, so they carry copies.
  it.each(['public/favicon.svg', 'src/landing/og/og.html'])('%s draws the same mark', (file) => {
    const { container } = render(<BrandMark />)
    const arms = [...container.querySelectorAll('path')].map((node) => node.getAttribute('d') as string)
    const copy = readFileSync(path.join(import.meta.dirname, '../../..', file), 'utf8')
    expect(arms).toHaveLength(2)
    for (const d of arms) expect(copy).toContain(d)
  })
})
