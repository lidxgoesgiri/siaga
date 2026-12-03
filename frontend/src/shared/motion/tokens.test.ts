import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { DURATION_MS, EASE, exitDuration } from './tokens'

const tokensCss = readFileSync(path.join(import.meta.dirname, '../styles/tokens.css'), 'utf8')

function cssToken(name: string): string {
  const match = new RegExp(`(?:^|[\\s;{])--${name}\\s*:\\s*([^;]+);`).exec(tokensCss)
  if (match === null) throw new Error(`--${name} is missing from tokens.css`)
  return match[1].trim()
}

function milliseconds(value: string): number {
  const match = /^(\d+(?:\.\d+)?)(ms|s)$/.exec(value)
  if (match === null) throw new Error(`"${value}" is not a CSS duration`)
  return match[2] === 's' ? Number(match[1]) * 1000 : Number(match[1])
}

function bezierPoints(value: string): number[] {
  const match = /^cubic-bezier\(([^)]*)\)$/.exec(value)
  if (match === null) throw new Error(`"${value}" is not a cubic-bezier()`)
  return match[1].split(',').map(Number)
}

describe('motion tokens', () => {
  it('match the durations in tokens.css', () => {
    expect(milliseconds(cssToken('dur-micro'))).toBe(DURATION_MS.micro)
    expect(milliseconds(cssToken('dur-ui'))).toBe(DURATION_MS.ui)
    expect(milliseconds(cssToken('dur-emph'))).toBe(DURATION_MS.emph)
  })

  it('match the easing curves in tokens.css', () => {
    expect(bezierPoints(cssToken('ease-out'))).toEqual([...EASE.out])
    expect(bezierPoints(cssToken('ease-in-out'))).toEqual([...EASE.inOut])
  })

  it('make exits 70% of the entrance, in whole milliseconds', () => {
    expect(exitDuration(DURATION_MS.micro)).toBe(84)
    expect(exitDuration(DURATION_MS.ui)).toBe(154)
    expect(exitDuration(DURATION_MS.emph)).toBe(252)
  })
})
