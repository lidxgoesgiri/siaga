import { render, waitFor } from '@testing-library/react'
import { Profiler } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { MotionPreferenceProvider } from '@/shared/motion/motion-preference'
import { CountUp } from './CountUp'

/** Everything is on screen as soon as it is observed. */
class VisibleObserver {
  callback: IntersectionObserverCallback
  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback
  }
  observe(target: Element) {
    this.callback([{ isIntersecting: true, target } as IntersectionObserverEntry], this as unknown as IntersectionObserver)
  }
  unobserve() {}
  disconnect() {}
}

function renderCount(reduced: boolean) {
  vi.stubGlobal('IntersectionObserver', VisibleObserver)
  vi.stubGlobal(
    'matchMedia',
    vi.fn((media: string) => ({ media, matches: reduced, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
  )
  const onRender = vi.fn()
  const { container } = render(
    <MotionPreferenceProvider>
      <Profiler id="count" onRender={onRender}>
        <CountUp value={1031} format={(v) => String(Math.round(v))} duration={0.3} />
      </Profiler>
    </MotionPreferenceProvider>,
  )
  return { digits: () => container.querySelector('[aria-hidden]')?.textContent, spoken: () => container.querySelector('.sr-only')?.textContent, onRender }
}

describe('CountUp', () => {
  it('counts up to the value without rendering React on every frame', async () => {
    const { digits, spoken, onRender } = renderCount(false)
    expect(spoken()).toBe('1031')
    await waitFor(() => expect(digits()).toBe('1031'))
    // The mount, and the moment it comes on screen.
    expect(onRender.mock.calls.length).toBeLessThanOrEqual(2)
  })

  it('shows the value at once with reduced motion', () => {
    expect(renderCount(true).digits()).toBe('1031')
  })
})
