import { fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { StickyScroll } from './sticky-scroll-reveal'

const STEPS = ['Score every post', 'Calibrate the threshold'].map((title) => ({ title, body: title }))
const visual = (index: number) => <p>drawing {index}</p>

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.stubGlobal('IntersectionObserver', class {
    observe() {}
    disconnect() {}
  })
})

describe('StickyScroll', () => {
  it('goes straight to a step from its number while the drawing is pinned', () => {
    const shown = vi.fn()
    // jsdom does not implement scrollIntoView.
    Element.prototype.scrollIntoView = function (this: HTMLElement) {
      shown(this.dataset.step)
    }
    render(<StickyScroll steps={STEPS} visual={visual} pinned />)
    const numbers = within(screen.getByRole('list', { name: 'Go to step' })).getAllByRole('button')
    expect(numbers.map((number) => number.textContent)).toEqual(['01 Score every post', '02 Calibrate the threshold'])
    expect(numbers.map((number) => number.getAttribute('aria-current'))).toEqual(['step', null])
    fireEvent.click(numbers[1])
    expect(shown).toHaveBeenCalledWith('1')
  })

  it('has no such numbers where every step shows its own drawing', () => {
    render(<StickyScroll steps={STEPS} visual={visual} pinned={false} />)
    expect(screen.getByText('drawing 1')).toBeDefined()
    expect(screen.queryByRole('button')).toBeNull()
  })
})
