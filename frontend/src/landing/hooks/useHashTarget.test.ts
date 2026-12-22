import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useHashTarget } from './useHashTarget'
import { lenisControl } from './useLenis'

const jumps: string[] = []
let pageGrows = () => {}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['performance'] })
  jumps.length = 0
  // jsdom does not implement scrollIntoView.
  Element.prototype.scrollIntoView = function (this: Element) {
    jumps.push(this.id)
  }
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        pageGrows = callback
      }
      observe() {}
      disconnect() {
        pageGrows = () => {}
      }
    },
  )
  document.body.innerHTML = '<section id="evidence"></section><section id="guarantee"></section>'
})

afterEach(() => {
  vi.useRealTimers()
  lenisControl.current = null
  window.history.replaceState(null, '', '/')
})

describe('useHashTarget', () => {
  it('jumps to the section in the address and stays on it while the page grows', () => {
    window.history.replaceState(null, '', '/#evidence')
    renderHook(() => useHashTarget())
    expect(jumps).toEqual(['evidence'])
    pageGrows()
    expect(jumps).toEqual(['evidence', 'evidence'])
  })

  it('leaves the page alone without a section in the address', () => {
    renderHook(() => useHashTarget())
    pageGrows()
    expect(jumps).toEqual([])
  })

  it('leaves a returning visitor where they were, and still follows the next link', () => {
    window.history.replaceState(null, '', '/#evidence')
    renderHook(() => useHashTarget('#evidence'))
    pageGrows()
    expect(jumps).toEqual([])
    window.history.replaceState(null, '', '/#guarantee')
    pageGrows()
    expect(jumps).toEqual(['guarantee'])
  })

  it.each(['wheel', 'touchmove', 'keydown', 'pointerdown'])('lets go when the visitor takes over with %s', (type) => {
    window.history.replaceState(null, '', '/#evidence')
    renderHook(() => useHashTarget())
    window.dispatchEvent(new Event(type))
    pageGrows()
    expect(jumps).toEqual(['evidence'])
  })

  it('lets go once the page has had time to settle', () => {
    window.history.replaceState(null, '', '/#evidence')
    renderHook(() => useHashTarget())
    // Slow connections bring the result files seconds after the sections.
    vi.advanceTimersByTime(8000)
    pageGrows()
    expect(jumps).toEqual(['evidence', 'evidence'])
    vi.advanceTimersByTime(3000)
    pageGrows()
    expect(jumps).toEqual(['evidence', 'evidence'])
  })

  it('follows a link clicked while the page still grows, and ends the smooth scroll it started', () => {
    renderHook(() => useHashTarget())
    const reset = vi.fn(() => jumps.push('reset'))
    lenisControl.current = { reset } as unknown as typeof lenisControl.current
    window.dispatchEvent(new Event('pointerdown'))
    window.history.replaceState(null, '', '/#guarantee')
    window.dispatchEvent(new Event('hashchange'))
    // The click scrolls by itself; only growth after it needs a new jump.
    expect(jumps).toEqual([])
    pageGrows()
    expect(jumps).toEqual(['reset', 'guarantee'])
  })

  it('follows a clicked link when the page grows before the hashchange event', () => {
    renderHook(() => useHashTarget())
    window.dispatchEvent(new Event('pointerdown'))
    window.history.replaceState(null, '', '/#guarantee')
    pageGrows()
    expect(jumps).toEqual(['guarantee'])
  })
})
