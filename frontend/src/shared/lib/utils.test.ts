import { describe, expect, it } from 'vitest'
import { cn } from './utils'

describe('cn', () => {
  it('joins class names and drops falsy values', () => {
    expect(cn('px-2', false, undefined, null, 'py-1', ['text-ink'], { 'font-mono': true, hidden: false })).toBe(
      'px-2 py-1 text-ink font-mono',
    )
  })

  it('lets a later Tailwind class override a conflicting earlier one', () => {
    expect(cn('px-2 text-ink', 'px-4')).toBe('text-ink px-4')
    expect(cn('bg-surface', 'bg-surface-raised')).toBe('bg-surface-raised')
  })
})
