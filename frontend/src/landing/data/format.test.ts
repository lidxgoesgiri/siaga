import { describe, expect, it } from 'vitest'
import { alphaLabel, count, eventName, hourLabel, percent, score, shortDate } from './format'

describe('format', () => {
  it('keeps small rates readable', () => {
    expect(percent(0.0239)).toBe('2.4%')
    expect(percent(0.0028)).toBe('0.28%')
    expect(percent(0)).toBe('0.0%')
    expect(percent(0.33, 0)).toBe('33%')
  })
  it('labels alphas as the dial shows them', () => {
    expect([0.02, 0.05, 0.1].map(alphaLabel)).toEqual(['2%', '5%', '10%'])
  })
  it('formats counts, scores, names and dates', () => {
    expect(count(11904)).toBe('11,904')
    expect(score(0.07847)).toBe('0.0785')
    expect(score(12.3433)).toBe('12.34')
    expect(eventName('hurricane_harvey_2017')).toBe('Hurricane Harvey 2017')
    expect(eventName('midwestern_us_floods_2019')).toBe('Midwestern US Floods 2019')
    expect(shortDate('2026-12-05T23:30:00Z')).toBe('Dec 5, 2026')
    expect(hourLabel('2017-08-26T04:00:00Z')).toBe('Aug 26, 04:00')
  })
})
