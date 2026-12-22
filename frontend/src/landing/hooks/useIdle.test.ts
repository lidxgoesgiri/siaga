import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useIdle } from './useIdle'

beforeEach(() => {
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('useIdle', () => {
  it('turns on after the given time, once the browser has nothing else to do', () => {
    const waiting: (() => void)[] = []
    vi.stubGlobal('requestIdleCallback', (callback: () => void) => waiting.push(callback))
    vi.stubGlobal('cancelIdleCallback', vi.fn())
    const { result } = renderHook(() => useIdle(1500))
    act(() => vi.advanceTimersByTime(1400))
    expect(waiting).toHaveLength(0)
    act(() => vi.advanceTimersByTime(200))
    expect(result.current).toBe(false)
    act(() => waiting[0]())
    expect(result.current).toBe(true)
  })

  it('turns on in a browser that cannot say when it is idle', () => {
    const { result } = renderHook(() => useIdle(1500))
    act(() => vi.advanceTimersByTime(1400))
    expect(result.current).toBe(false)
    act(() => vi.advanceTimersByTime(600))
    expect(result.current).toBe(true)
  })
})
