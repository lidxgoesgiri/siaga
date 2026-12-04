import { act, renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { MotionPreferenceProvider, useMotionPreference } from './motion-preference'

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

describe('useMotionPreference', () => {
  it('animates when reduced motion is not requested', () => {
    mockReducedMotion(false)
    const { result } = renderPreference()
    expect(result.current).toEqual({ reducedMotion: false, animate: true })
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

  it('throws outside MotionPreferenceProvider', () => {
    mockReducedMotion(false)
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(() => renderHook(() => useMotionPreference())).toThrow(/inside <MotionPreferenceProvider>/)
  })
})
