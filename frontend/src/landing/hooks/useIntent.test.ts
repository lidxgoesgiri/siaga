import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useIntent } from './useIntent'

afterEach(() => {
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
  Object.defineProperty(window, 'scrollY', { value: 0, configurable: true })
})

function scrollTo(y: number) {
  Object.defineProperty(window, 'scrollY', { value: y, configurable: true })
  window.dispatchEvent(new Event('scroll'))
}

describe('useIntent', () => {
  it('stays off for a page that is only opened', () => {
    const { result } = renderHook(() => useIntent({ pointer: true }))
    expect(result.current.ready).toBe(false)
  })

  it('turns on after a real scroll, not a jitter of a few pixels', () => {
    scrollTo(0)
    const { result } = renderHook(() => useIntent())
    act(() => scrollTo(3))
    expect(result.current.ready).toBe(false)
    act(() => scrollTo(40))
    expect(result.current.ready).toBe(true)
  })

  it('counts a pointer move only when asked to', () => {
    const plain = renderHook(() => useIntent())
    const pointer = renderHook(() => useIntent({ pointer: true }))
    act(() => {
      window.dispatchEvent(new Event('pointermove'))
    })
    expect(plain.result.current.ready).toBe(false)
    expect(pointer.result.current.ready).toBe(true)
  })

  it('starts on when the address links to an anchor further down', () => {
    window.history.replaceState(null, '', '/#evidence')
    const { result } = renderHook(() => useIntent())
    expect(result.current.ready).toBe(true)
  })

  it('turns on when asked to', () => {
    const { result } = renderHook(() => useIntent())
    act(() => result.current.trigger())
    expect(result.current.ready).toBe(true)
  })

  it('turns on by itself after the idle time, only when one is given', () => {
    vi.useFakeTimers()
    const plain = renderHook(() => useIntent())
    const idle = renderHook(() => useIntent({ idleMs: 1500 }))
    act(() => vi.advanceTimersByTime(1400))
    expect(idle.result.current.ready).toBe(false)
    act(() => vi.advanceTimersByTime(3000))
    expect(idle.result.current.ready).toBe(true)
    expect(plain.result.current.ready).toBe(false)
  })
})
