import { act, render, renderHook } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { useIntent } from './useIntent'

afterEach(() => {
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

  it('reads the scroll position before its markup is on the page, as later that forces a layout', () => {
    const onPage: boolean[] = []
    Object.defineProperty(window, 'scrollY', {
      configurable: true,
      get: () => {
        onPage.push(document.querySelector('article') !== null)
        return 0
      },
    })
    function Page() {
      useIntent()
      return createElement('article')
    }
    render(createElement(Page))
    expect(onPage).toEqual([false])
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
})
