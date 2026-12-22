import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { TermHint } from './TermHint'

const DEFINITION = 'The share of urgent posts Siaga may miss.'

function renderHint() {
  render(
    <p className="relative">
      At most <TermHint term="α" definition={DEFINITION} />, with 95% confidence. <a href="#evidence">Evidence</a>
    </p>,
  )
  return screen.getByRole('button', { name: 'α' })
}

describe('TermHint', () => {
  it('opens its definition from a native button and closes it on Escape', () => {
    const term = renderHint()
    // A native button, so Enter and Space press it as well.
    expect(term.tagName).toBe('BUTTON')
    expect(term.getAttribute('aria-expanded')).toBe('false')
    // The live region is there before its text, so the definition is announced when it opens.
    const live = term.parentElement?.querySelector('[aria-live="polite"]')
    expect(live?.textContent).toBe('')

    fireEvent.click(term)
    expect(term.getAttribute('aria-expanded')).toBe('true')
    expect(live?.textContent).toBe(DEFINITION)

    fireEvent.keyDown(term, { key: 'Escape' })
    expect(term.getAttribute('aria-expanded')).toBe('false')
    expect(live?.textContent).toBe('')
  })

  it.each([
    ['the term is pressed again', (term: HTMLElement) => fireEvent.click(term)],
    ['the page is pressed', () => fireEvent.pointerDown(document.body)],
    ['the focus moves on', (term: HTMLElement) => fireEvent.blur(term, { relatedTarget: screen.getByRole('link') })],
  ])('closes when %s', (_when, act) => {
    const term = renderHint()
    fireEvent.click(term)
    act(term)
    expect(term.getAttribute('aria-expanded')).toBe('false')
  })
})
