import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { THEME_COLOR } from '@/shared/theme/theme'
import { readToken } from './read-token'

const THEMES = ['dark', 'light'] as const
type Theme = (typeof THEMES)[number]

const file = (...parts: string[]) => readFileSync(path.join(import.meta.dirname, ...parts), 'utf8')

/** The first group of a pattern in a text, or an error that says what is missing. */
function find(pattern: RegExp, text: string, what: string): string {
  const match = pattern.exec(text)
  if (match === null) throw new Error(`${what} is missing`)
  return match[1]
}

/** The light palette is on :root, and the dark one overrides it on html.dark. */
const tokensCss = file('tokens.css')
const PALETTE_CSS: Record<Theme, string> = {
  dark: find(/^html\.dark \{([^}]*)\}/m, tokensCss, 'html.dark in tokens.css'),
  light: find(/^:root \{([^}]*)\}/m, tokensCss, ':root in tokens.css'),
}

const hexToken = (theme: Theme, name: string) =>
  find(new RegExp(`^\\s*--${name}: (#[0-9a-fA-F]{6});`, 'm'), PALETTE_CSS[theme], `--${name} (${theme}) as #rrggbb`)

/** The two color blocks of DESIGN.md's front matter. */
const designMd = file('../../../../DESIGN.md')
const PALETTE_DOC: Record<Theme, string> = {
  dark: find(/^colors:\n((?: {2}.*\n)+)/m, designMd, 'colors in DESIGN.md'),
  light: find(/^colors-light:\n((?: {2}.*\n)+)/m, designMd, 'colors-light in DESIGN.md'),
}

const designColor = (theme: Theme, name: string) =>
  find(new RegExp(`^  ${name}: "(#[0-9a-fA-F]{6})"$`, 'm'), PALETTE_DOC[theme], `${name} (${theme}) in DESIGN.md`)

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

/** What a color with that opacity looks like on a background. */
function blend(color: string, background: string, opacity: number): string {
  const channel = (offset: number) => {
    const [over, under] = [color, background].map((hex) => Number.parseInt(hex.slice(offset, offset + 2), 16))
    return Math.round(over * opacity + under * (1 - opacity)).toString(16).padStart(2, '0')
  }
  return `#${channel(1)}${channel(3)}${channel(5)}`
}

describe.each(THEMES)('%s palette', (theme) => {
  const ratio = (a: string, b: string) => contrast(hexToken(theme, a), hexToken(theme, b))

  it.each(['canvas', 'surface', 'surface-raised'])('is readable on --%s', (background) => {
    for (const text of ['ink', 'ink-dim', 'emergency', 'verify']) {
      expect(ratio(text, background), `--${text}`).toBeGreaterThanOrEqual(4.5)
    }
    // Control borders, the threshold line and the focus ring.
    for (const mark of ['input', 'signal']) {
      expect(ratio(mark, background), `--${mark}`).toBeGreaterThanOrEqual(3)
    }
  })

  it('has readable text on its yellow and red fills', () => {
    expect(ratio('on-signal', 'signal-fill')).toBeGreaterThanOrEqual(4.5)
    expect(ratio('on-emergency', 'emergency')).toBeGreaterThanOrEqual(4.5)
  })

  it('keeps section titles at 3:1 from the first frame of their scroll animation', () => {
    const start = find(/@keyframes landing-title-word \{\s*from \{\s*opacity: ([\d.]+);/, file('../../landing/landing.css'), 'the first frame')
    const canvas = hexToken(theme, 'canvas')
    expect(contrast(blend(hexToken(theme, 'ink'), canvas, Number(start)), canvas)).toBeGreaterThanOrEqual(3)
  })

  it.each([
    ['canvas', 'canvas'],
    ['surface', 'surface-1'],
    ['surface-raised', 'surface-2'],
    ['ink', 'ink'],
    ['ink-dim', 'ink-dim'],
    ['signal', 'signal'],
    ['signal-fill', 'signal-fill'],
    ['on-signal', 'on-signal'],
    ['emergency', 'emergency'],
    ['on-emergency', 'on-emergency'],
    ['verify', 'verify'],
    ['border', 'hairline'],
    ['input', 'control-border'],
  ])('--%s is the color DESIGN.md calls %s', (token, name) => {
    expect(hexToken(theme, token).toUpperCase()).toBe(designColor(theme, name).toUpperCase())
  })

  it('tints the bars of the browser like the page', () => {
    expect(THEME_COLOR[theme]).toBe(hexToken(theme, 'canvas'))
  })
})

describe('text on a yellow or red fill', () => {
  it('has its own color, because the page color turns light in the light theme', () => {
    const sources = import.meta.glob<string>('/src/**/*.tsx', { query: '?raw', import: 'default', eager: true })
    const wrong = Object.entries(sources).flatMap(([path, source]) =>
      source
        .split('\n')
        .filter((line) => /\bbg-(signal(-fill)?|primary|emergency|destructive)(?![\w/-])/.test(line) && /\btext-(canvas|background)\b/.test(line))
        .map((line) => `${path}: ${line.trim()}`),
    )
    expect(Object.keys(sources).length).toBeGreaterThan(50)
    expect(wrong).toEqual([])
  })
})

describe('readToken', () => {
  afterEach(() => document.documentElement.removeAttribute('style'))

  it('falls back where the stylesheet is missing', () => {
    expect(readToken('--ink-dim', '#9AA3AF')).toBe('#9AA3AF')
  })

  it('reads the token from the root element, without the space CSS keeps', () => {
    document.documentElement.setAttribute('style', '--ink-dim: #123456')
    expect(readToken('--ink-dim', '#9AA3AF')).toBe('#123456')
  })
})
