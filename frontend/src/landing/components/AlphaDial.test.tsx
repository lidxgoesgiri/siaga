import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import { AlphaDial, type DialOption } from './AlphaDial'

const OPTIONS: DialOption[] = [
  { alpha: 0.02, certifiable: false, reason: 'needs 183 P0 posts, calibration has 120' },
  { alpha: 0.05, certifiable: true, reason: null },
  { alpha: 0.1, certifiable: true, reason: null },
]

function Harness() {
  const [value, setValue] = useState(0.05)
  return (
    <>
      <AlphaDial options={OPTIONS} value={value} onChange={setValue} />
      <output data-testid="value">{value}</output>
    </>
  )
}

describe('AlphaDial', () => {
  it('is a radio group with one checked option in the tab order', () => {
    render(<Harness />)
    const radios = screen.getAllByRole('radio')
    expect(screen.getByRole('radiogroup')).toBeDefined()
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual(['false', 'true', 'false'])
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, 0, -1])
  })

  it('moves and selects with the arrow keys', () => {
    render(<Harness />)
    fireEvent.keyDown(screen.getByRole('radio', { name: /^5%/ }), { key: 'ArrowRight' })
    expect(screen.getByTestId('value').textContent).toBe('0.1')
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: /^10%/ }))
  })

  it('focuses an alpha that cannot be certified, explains why, and keeps the selection', () => {
    render(<Harness />)
    fireEvent.keyDown(screen.getByRole('radio', { name: /^5%/ }), { key: 'ArrowLeft' })
    const disabled = screen.getByRole('radio', { name: /^2%/ })
    expect(document.activeElement).toBe(disabled)
    expect(disabled.getAttribute('aria-disabled')).toBe('true')
    expect(screen.getByTestId('value').textContent).toBe('0.05')
    fireEvent.click(disabled)
    expect(screen.getByTestId('value').textContent).toBe('0.05')
    expect(screen.getByText(/2% cannot be certified: needs 183 P0 posts/)).toBeDefined()
  })
})
