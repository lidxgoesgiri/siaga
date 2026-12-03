import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MOTION_PAUSED_STORAGE_KEY, MotionPreferenceProvider, useMotionPreference } from './motion-preference'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

/** Replaces window.matchMedia with a controllable prefers-reduced-motion query. */
function mockReducedMotion(initiallyReduced: boolean) {
  let reduced = initiallyReduced
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      media: query,
      get matches() {
        return query === REDUCED_MOTION_QUERY && reduced
      },
      onchange: null,
      addEventListener: (_type: 'change', listener: (event: MediaQueryListEvent) => void) => listeners.add(listener),
      removeEventListener: (_type: 'change', listener: (event: MediaQueryListEvent) => void) =>
        listeners.delete(listener),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    })),
  )
  return {
    setReduced(next: boolean) {
      reduced = next
      for (const listener of listeners) listener({ matches: next, media: REDUCED_MOTION_QUERY } as MediaQueryListEvent)
    },
    listenerCount: () => listeners.size,
  }
}

function wrapper({ children }: { children: ReactNode }) {
  return <MotionPreferenceProvider>{children}</MotionPreferenceProvider>
}

function renderPreference() {
  return renderHook(() => useMotionPreference(), { wrapper })
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  window.localStorage.clear()
})

describe('useMotionPreference', () => {
  it('animates when reduced motion is not requested and motion is not paused', () => {
    mockReducedMotion(false)
    const { result } = renderPreference()
    expect(result.current).toMatchObject({ reducedMotion: false, paused: false, animate: true })
  })

  it('follows prefers-reduced-motion, including changes while the page is open', () => {
    const media = mockReducedMotion(true)
    const { result } = renderPreference()
    expect(result.current).toMatchObject({ reducedMotion: true, animate: false })

    act(() => media.setReduced(false))
    expect(result.current).toMatchObject({ reducedMotion: false, animate: true })

    act(() => media.setReduced(true))
    expect(result.current).toMatchObject({ reducedMotion: true, animate: false })
  })

  it('stops listening to the media query on unmount', () => {
    const media = mockReducedMotion(false)
    const { unmount } = renderPreference()
    expect(media.listenerCount()).toBe(1)
    unmount()
    expect(media.listenerCount()).toBe(0)
  })

  it('pauses motion and stores the choice in localStorage', () => {
    mockReducedMotion(false)
    const { result } = renderPreference()

    act(() => result.current.setPaused(true))
    expect(result.current).toMatchObject({ paused: true, animate: false })
    expect(window.localStorage.getItem(MOTION_PAUSED_STORAGE_KEY)).toBe('true')

    act(() => result.current.setPaused(false))
    expect(result.current).toMatchObject({ paused: false, animate: true })
    expect(window.localStorage.getItem(MOTION_PAUSED_STORAGE_KEY)).toBe('false')
  })

  it('restores a stored pause on the next visit', () => {
    mockReducedMotion(false)
    window.localStorage.setItem(MOTION_PAUSED_STORAGE_KEY, 'true')
    const { result } = renderPreference()
    expect(result.current).toMatchObject({ paused: true, animate: false })
  })

  it('keeps working in memory when localStorage is unavailable', () => {
    mockReducedMotion(false)
    const blocked = () => {
      throw new DOMException('Storage is blocked', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)

    const { result } = renderPreference()
    expect(result.current.paused).toBe(false)
    act(() => result.current.setPaused(true))
    expect(result.current).toMatchObject({ paused: true, animate: false })
  })

  it('keeps setPaused stable across renders', () => {
    const media = mockReducedMotion(false)
    const { result } = renderPreference()
    const { setPaused } = result.current
    act(() => media.setReduced(true))
    act(() => result.current.setPaused(true))
    expect(result.current.setPaused).toBe(setPaused)
  })

  it('throws outside MotionPreferenceProvider', () => {
    mockReducedMotion(false)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => renderHook(() => useMotionPreference())).toThrow(/inside <MotionPreferenceProvider>/)
  })
})
