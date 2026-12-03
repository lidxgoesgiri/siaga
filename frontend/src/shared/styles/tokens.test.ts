import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const tokensCss = readFileSync(path.join(import.meta.dirname, 'tokens.css'), 'utf8')

function hexToken(name: string): string {
  const match = new RegExp(`(?:^|[\\s;{])--${name}\\s*:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(tokensCss)
  if (match === null) throw new Error(`--${name} is not a #rrggbb color in tokens.css`)
  return match[1]
}

// WCAG 2.x relative luminance and contrast ratio.
function luminance(hex: string): number {
  const channel = (offset: number) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}

function contrast(a: string, b: string): number {
  const [lighter, darker] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (lighter + 0.05) / (darker + 0.05)
}

describe('palette contrast', () => {
  const backgrounds = ['canvas', 'surface', 'surface-raised']

  it.each(backgrounds)('text colors reach 4.5:1 on --%s', (background) => {
    for (const text of ['ink', 'ink-dim', 'emergency', 'verify']) {
      expect(contrast(hexToken(text), hexToken(background)), `--${text}`).toBeGreaterThanOrEqual(4.5)
    }
  })

  it.each(backgrounds)('control borders (--input) and the focus ring reach 3:1 on --%s', (background) => {
    expect(contrast(hexToken('input'), hexToken(background)), '--input').toBeGreaterThanOrEqual(3)
    expect(contrast(hexToken('signal'), hexToken(background)), '--signal').toBeGreaterThanOrEqual(3)
  })

  it('canvas text on the yellow primary button reaches 4.5:1', () => {
    expect(contrast(hexToken('canvas'), hexToken('signal'))).toBeGreaterThanOrEqual(4.5)
  })
})
