import { describe, expect, it } from 'vitest'
import { mostUrgent } from './most-urgent'

/**
 * How often the bound falls below the truth at some moment of the reading, exactly: every way to
 * read a pile of `size` messages, `urgent` of them urgent, in random order.
 */
function everWrong(size: number, urgent: number): number {
  let wrong = 0
  // Chance of having found k urgent ones so far while the bound never fell below the truth.
  let right = new Map([[0, 1]])
  for (let read = 1; read <= size; read++) {
    const next = new Map<number, number>()
    for (const [found, chance] of right) {
      const hit = (urgent - found) / (size - read + 1)
      for (const [k, p] of [[found + 1, chance * hit], [found, chance * (1 - hit)]] as const) {
        if (p === 0) continue
        if (mostUrgent(size, read, k) < urgent) wrong += p
        else next.set(k, (next.get(k) ?? 0) + p)
      }
    }
    right = next
  }
  return wrong
}

describe('the most urgent messages a pile can hold', () => {
  it('is wrong in at most 5% of readings, however often it is looked at', () => {
    for (const size of [1, 2, 7, 17, 40]) {
      for (let urgent = 0; urgent <= size; urgent++) {
        expect(everWrong(size, urgent), `${urgent} urgent of ${size}`).toBeLessThanOrEqual(0.05)
      }
    }
  })

  it('says nothing before the first message and everything after the last', () => {
    expect(mostUrgent(17, 0, 0)).toBe(17)
    expect(mostUrgent(17, 17, 0)).toBe(0)
    expect(mostUrgent(17, 17, 2)).toBe(2)
    expect(mostUrgent(0, 0, 0)).toBe(0)
  })

  it('narrows as messages turn out not to be urgent, and widens when one is', () => {
    expect([5, 10, 15].map((read) => mostUrgent(17, read, 0))).toEqual([6, 3, 1])
    expect(mostUrgent(17, 10, 1)).toBeGreaterThan(mostUrgent(17, 10, 0))
    expect(mostUrgent(5000, 60, 0)).toBeLessThan(500)
  })
})
