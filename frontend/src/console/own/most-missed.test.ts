import { describe, expect, it } from 'vitest'
import { mostMissed } from './most-missed'

describe('mostMissed', () => {
  it("matches SciPy's one-sided Clopper-Pearson bound", () => {
    expect(mostMissed(0, 21, 0.05)).toBeCloseTo(0.1329, 4)
    expect(mostMissed(1, 21, 0.05)).toBeCloseTo(0.2067, 4)
    expect(mostMissed(3, 40, 0.05)).toBeCloseTo(0.1826, 4)
    expect(mostMissed(0, 21, 0.05 / 3)).toBeCloseTo(0.1771, 4)
  })

  it('holds at the edges of a full run', () => {
    expect(mostMissed(299, 300, 0.05)).toBeCloseTo(0.9998, 4)
    expect(mostMissed(300, 300, 0.05)).toBe(1)
    expect(mostMissed(0, 1, 0.05)).toBeCloseTo(0.95, 4)
  })
})
