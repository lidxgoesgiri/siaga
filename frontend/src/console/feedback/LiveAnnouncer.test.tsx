import { act, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ANNOUNCE_EVERY_MS, LiveAnnouncer } from './LiveAnnouncer'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('LiveAnnouncer', () => {
  it('says what came since the last time in one message: urgent cards and drafts to decide', () => {
    const { rerender } = render(<LiveAnnouncer arrivals={0} drafts={0} />)
    const region = screen.getByTestId('live-announcer')
    const later = (arrivals: number, drafts: number) => {
      rerender(<LiveAnnouncer arrivals={arrivals} drafts={drafts} />)
      act(() => vi.advanceTimersByTime(ANNOUNCE_EVERY_MS))
      return region.textContent
    }
    expect(later(0, 0)).toBe('')
    expect(later(1, 0)).toBe('1 new urgent message in the queue.')
    expect(later(4, 1)).toBe('3 new urgent messages in the queue. 1 new draft to decide.')
    expect(later(4, 3)).toBe('2 new drafts to decide.')
    // Nothing new: the region keeps its text, which is not read again.
    expect(later(4, 3)).toBe('2 new drafts to decide.')
  })
})
