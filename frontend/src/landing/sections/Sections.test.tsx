import { act, render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Sections from './Sections'

const onMount = vi.fn()
/** What the page asked to run once the browser is idle. */
let waiting: (() => void)[] = []

beforeEach(() => {
  vi.useFakeTimers()
  waiting = []
  onMount.mockClear()
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => waiting.push(callback))
  vi.stubGlobal('cancelIdleCallback', vi.fn())
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal('ResizeObserver', Observer)
  // The result files never arrive: what they fill in is not the point here.
  vi.stubGlobal('fetch', () => new Promise(() => {}))
})

afterEach(() => {
  vi.useRealTimers()
})

const page = (gradual: boolean) => (
  <MemoryRouter>
    <Sections hero={{ status: 'missing' }} gradual={gradual} onMount={onMount} />
  </MemoryRouter>
)

const sections = () => [...document.querySelectorAll('section')]
const nextIdleMoment = () =>
  act(() => {
    vi.advanceTimersByTime(200)
    waiting.shift()?.()
  })

describe('Sections', () => {
  it('are all on the page at once for a visitor who uses it', () => {
    render(page(false))
    expect(sections()).toHaveLength(8)
    expect(onMount).toHaveBeenCalledTimes(1)
  })

  it('come in one per idle moment on a page that is only open', () => {
    render(page(true))
    expect(sections().map(({ id }) => id)).toEqual(['problem'])
    nextIdleMoment()
    expect(sections().map(({ id }) => id)).toEqual(['problem', 'how-it-works'])
    for (let step = 0; step < 5; step++) nextIdleMoment()
    expect(sections()).toHaveLength(7)
    expect(onMount).not.toHaveBeenCalled()
    nextIdleMoment()
    expect(sections()).toHaveLength(8)
    expect(onMount).toHaveBeenCalledTimes(1)
  })

  it('stay as they are and are joined by the rest when somebody starts to use the page', () => {
    const { rerender } = render(page(true))
    const [first] = sections()
    rerender(page(false))
    expect(sections()).toHaveLength(8)
    expect(sections()[0]).toBe(first)
    expect(onMount).toHaveBeenCalledTimes(1)
  })
})
