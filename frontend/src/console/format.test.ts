import { describe, expect, it } from 'vitest'
import { formatClock, formatEventTime, formatScore, plural } from './format'

describe('console formatting', () => {
  it('formats event times', () => {
    expect(formatEventTime(0)).toBe('T+0:00:00')
    expect(formatEventTime(11759.7)).toBe('T+3:15:59')
  })
  it('formats clocks, scores and counts', () => {
    expect(formatClock('2026-12-05T09:00:07.127Z')).toBe('09:00:07 UTC')
    expect(formatScore(1.23456)).toBe('1.235')
    expect(formatScore(null)).toBe('–')
    expect(plural(1, 'report')).toBe('1 report')
    expect(plural(1200, 'report')).toBe('1,200 reports')
  })
})
