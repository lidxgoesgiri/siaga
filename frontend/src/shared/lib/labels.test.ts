import { describe, expect, it } from 'vitest'
import { CLASS_LABEL, HUMAID_CLASSES, formatAlpha, formatPercent, isP0Class, originText } from './labels'

describe('labels', () => {
  it('labels every HumAID class once', () => {
    expect(new Set(HUMAID_CLASSES).size).toBe(10)
    expect(Object.keys(CLASS_LABEL).sort()).toEqual([...HUMAID_CLASSES].sort())
  })
  it('knows the P0 classes', () => {
    expect(isP0Class('missing_or_found_people')).toBe(true)
    expect(isP0Class('caution_and_advice')).toBe(false)
  })
  it('formats alpha and rates', () => {
    expect(formatAlpha(0.02)).toBe('2%')
    expect(formatAlpha(0.1)).toBe('10%')
    expect(formatPercent(0.12345)).toBe('12.3%')
    expect(formatPercent(null)).toBe('–')
  })
  it('names a recorded run, whatever the origin of the card', () => {
    expect(originText('replay')).toBe('replay')
    expect(originText('replay', true)).toBe('recorded run')
  })
})
