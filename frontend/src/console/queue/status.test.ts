import { describe, expect, it } from 'vitest'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording, type ActionApplied, type Card } from '@/contract'
import { applyEnvelopes, initialConsoleState } from '../data/store'
import { formatClock } from '../format'
import { statusOf } from './status'

const card = applyEnvelopes(initialConsoleState(), parseRecording(mockRunText).events).cards[0] as Card
const at = '2026-12-27T08:12:00Z'
const acted = (action: Partial<ActionApplied>) =>
  statusOf({ ...card, action: { id: 'a', message_id: card.id, action: 'acknowledge', role: null, class: null, at, ...action } }).text

describe('the status of a card', () => {
  it('says who acted, on a server that knows', () => {
    const time = formatClock(at)
    expect(acted({})).toBe(`Acknowledged ${time}`)
    expect(acted({ by: 'Dewi' })).toBe(`Acknowledged ${time}, by Dewi`)
    expect(acted({ action: 'assign', role: 'sar', by: 'Dewi' })).toBe(`Assigned: SAR ${time}, by Dewi`)
    expect(acted({ action: 'wrong_class', class: 'not_humanitarian', by: 'Dewi' })).toMatch(/^Wrong class: .+, by Dewi$/)
  })

  it('says what the team made of it', () => {
    expect(acted({ action: 'take', role: 'sar' })).toBe(`Taken: SAR ${formatClock(at)}`)
    expect(acted({ action: 'finish', role: 'medical' })).toBe(`Done: Medical ${formatClock(at)}`)
  })
})
