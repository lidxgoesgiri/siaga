import { describe, expect, it } from 'vitest'
import type { HeroMessage } from '@/contract'
import sample from '@fixtures/data/hero-sample.json'
import {
  buildDots,
  computeLayout,
  countsAt,
  dotAt,
  FINAL_MS,
  finalCounts,
  gDomain,
  INITIAL_ELAPSED_MS,
  PLAY_MS,
  TRAVEL_MS,
  yOfG,
} from './flow'

const messages = sample.messages as HeroMessage[]

describe('hero flow', () => {
  const dots = buildDots(messages)

  it('keeps every post and orders them by arrival over the play time', () => {
    expect(dots).toHaveLength(messages.length)
    for (let i = 1; i < dots.length; i += 1) expect(dots[i].spawnAt).toBeGreaterThanOrEqual(dots[i - 1].spawnAt)
    expect(dots[0].spawnAt).toBe(0)
    expect(dots[dots.length - 1].spawnAt).toBeCloseTo(PLAY_MS)
  })

  it('sends each post where the gate decision in the file sends it', () => {
    for (const dot of dots) {
      if (dot.message.passed) expect(dot.fate).toBe('read')
      else expect(dot.fate).toBe(dot.message.is_p0 ? 'missed' : 'summary')
    }
  })

  it('counts nothing at the start and the file totals once every post has settled', () => {
    expect(countsAt(dots, 0)).toEqual({ scanned: 0, read: 0, missed: 0 })
    expect(countsAt(dots, FINAL_MS)).toEqual(finalCounts(messages))
  })

  it('opens on a stream that is already running: posts scanned, some of them read', () => {
    const opening = countsAt(dots, INITIAL_ELAPSED_MS)
    expect(opening.scanned).toBeGreaterThan(0)
    expect(opening.read).toBeGreaterThan(0)
    expect(opening.scanned).toBeLessThan(messages.length)
  })

  it('counts monotonically while the event plays', () => {
    let previous = 0
    for (let at = 0; at <= FINAL_MS; at += 1000) {
      const { scanned } = countsAt(dots, at)
      expect(scanned).toBeGreaterThanOrEqual(previous)
      previous = scanned
    }
  })

  it('puts g = 1 on the threshold line, posts above it higher on screen', () => {
    const domain = gDomain(messages)
    expect(domain[0]).toBeLessThan(0)
    expect(domain[1]).toBeGreaterThan(0)
    const layout = computeLayout(600, 400, domain, finalCounts(messages).read)
    expect(yOfG(1, domain, layout)).toBeCloseTo(layout.lineY)
    expect(yOfG(5, domain, layout)).toBeLessThan(layout.lineY)
    expect(yOfG(0.2, domain, layout)).toBeGreaterThan(layout.lineY)
  })

  it('stacks read posts above the line and parks missed P0 posts below it, ringed', () => {
    const domain = gDomain(messages)
    const layout = computeLayout(600, 400, domain, finalCounts(messages).read)
    for (const dot of dots) {
      const state = dotAt(dot, dot.spawnAt + TRAVEL_MS + 10_000, layout, domain)
      if (dot.fate === 'read') expect(state.y).toBeLessThan(layout.lineY)
      if (dot.fate === 'missed') {
        expect(state.y).toBeGreaterThan(layout.lineY)
        expect(state.ring).toBe(true)
      }
      if (dot.fate === 'summary') expect(state.visible).toBe(false)
    }
  })
})
