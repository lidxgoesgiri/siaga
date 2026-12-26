import { describe, expect, it } from 'vitest'
import { splitAtQuote } from './quote'

describe('splitAtQuote', () => {
  it('finds the words of a quote as the server check does: in any case, with any punctuation between them', () => {
    expect(splitAtQuote('SOS! 14-20 People stuck, on first-floor near #Cochin.', '14 20 people stuck on FIRST FLOOR')).toEqual([
      'SOS! ',
      '14-20 People stuck, on first-floor',
      ' near #Cochin.',
    ])
  })

  it('takes whole words only', () => {
    expect(splitAtQuote('unstuck, then stuck here', 'stuck here')).toEqual(['unstuck, then ', 'stuck here', ''])
    expect(splitAtQuote('they are unstuck here', 'stuck here')).toBeNull()
  })

  it('keeps letters with marks of other scripts together', () => {
    expect(splitAtQuote('ആലുവ വെള്ളം കയറി, help', 'വെള്ളം കയറി')).toEqual(['ആലുവ ', 'വെള്ളം കയറി', ', help'])
  })

  it('gives nothing for a quote without words or one that is not there', () => {
    expect(splitAtQuote('need food', '…')).toBeNull()
    expect(splitAtQuote('need food', 'need food now')).toBeNull()
  })
})
