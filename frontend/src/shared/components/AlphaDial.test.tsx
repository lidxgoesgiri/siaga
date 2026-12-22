import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AlphaDial, type AlphaDialOption } from './AlphaDial'

const options: AlphaDialOption[] = [
  { alpha: 0.02, selectable: false, reason: 'Too few calibration examples for 2%.' },
  { alpha: 0.05, selectable: true, reason: null },
  { alpha: 0.1, selectable: true, reason: null },
]

describe('AlphaDial', () => {
  it('is a radiogroup with the selected option as the only tab stop', () => {
    render(<AlphaDial options={options} value={0.05} onChange={() => {}} />)
    const group = screen.getByRole('radiogroup', { name: 'Missed-urgent limit α' })
    expect(group).toBeDefined()
    const radios = screen.getAllByRole('radio')
    expect(radios.map((r) => r.getAttribute('tabindex'))).toEqual(['-1', '0', '-1'])
    expect(screen.getByRole('radio', { name: /5%/ }).getAttribute('aria-checked')).toBe('true')
  })

  it('moves and selects with the arrow keys', () => {
    const onChange = vi.fn()
    render(<AlphaDial options={options} value={0.05} onChange={onChange} />)
    fireEvent.keyDown(screen.getByRole('radio', { name: /5%/ }), { key: 'ArrowRight' })
    expect(onChange).toHaveBeenCalledWith(0.1)
  })

  it('keeps an option that cannot be certified focusable, unchanged and explained', () => {
    const onChange = vi.fn()
    render(<AlphaDial options={options} value={0.05} onChange={onChange} />)
    const locked = screen.getByRole('radio', { name: /2%/ })
    expect(locked.getAttribute('aria-disabled')).toBe('true')
    expect(locked.hasAttribute('disabled')).toBe(false)
    fireEvent.keyDown(screen.getByRole('radio', { name: /5%/ }), { key: 'ArrowLeft' })
    expect(onChange).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(locked)
    fireEvent.click(locked)
    expect(onChange).not.toHaveBeenCalled()
    // In the option's description and in the note under the dial.
    expect(screen.getAllByText('Too few calibration examples for 2%.')).toHaveLength(2)
  })

  it('turns the whole dial off with a reason', () => {
    const onChange = vi.fn()
    render(<AlphaDial options={options} value={0.05} onChange={onChange} disabledReason="Recorded run." />)
    fireEvent.click(screen.getByRole('radio', { name: /10%/ }))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByText('Recorded run.')).toBeDefined()
    // Every other stop is locked, for this reason and not for want of a certificate.
    expect(screen.getAllByRole('radio').map((radio) => radio.textContent)).toEqual([
      expect.stringContaining('2% (locked)'),
      '5%',
      expect.stringContaining('10% (locked)'),
    ])
  })
})
