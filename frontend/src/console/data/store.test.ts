import { describe, expect, it } from 'vitest'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording, type SseEnvelope } from '@/contract'
import {
  applyEnvelope,
  applyEnvelopes,
  compareCards,
  initialConsoleState,
  searchBelowLine,
  type ConsoleState,
} from './store'

const recording = parseRecording(mockRunText)
const lastIndexOf = (name: SseEnvelope['event']) =>
  recording.events.map((e) => e.event).lastIndexOf(name)

function foldUntil(predicate: (e: SseEnvelope) => boolean): ConsoleState {
  const stop = recording.events.findIndex(predicate)
  return applyEnvelopes(initialConsoleState(), recording.events.slice(0, stop))
}

describe('console store', () => {
  it('agrees with the counts the server reports before the alpha change', () => {
    const lastSnapshot = lastIndexOf('queue.snapshot')
    const events = recording.events.slice(0, lastSnapshot)
    const state = applyEnvelopes(initialConsoleState(), events)
    const guarantee = state.guarantee
    expect(guarantee).not.toBeNull()
    // The last guarantee.updated can be older than a few decisions; compare at that point.
    const lastGuarantee = events.map((e) => e.event).lastIndexOf('guarantee.updated')
    const atGuarantee = applyEnvelopes(initialConsoleState(), events.slice(0, lastGuarantee + 1))
    expect(atGuarantee.decided).toBe(atGuarantee.guarantee?.decided)
    expect(atGuarantee.cards.length).toBe(atGuarantee.guarantee?.queued)
    expect(atGuarantee.cards.filter((c) => c.promoted).length).toBe(atGuarantee.guarantee?.promoted)
    expect(atGuarantee.audit.length).toBe(atGuarantee.guarantee?.audited)
    expect(atGuarantee.summary.total + atGuarantee.cards.length).toBe(atGuarantee.decided)
  })

  it('keeps cards in display order', () => {
    const state = foldUntil((e) => e.event === 'llm.state' && e.data.breaker === 'open')
    const sorted = [...state.cards].sort(compareCards)
    expect(state.cards.map((c) => c.id)).toEqual(sorted.map((c) => c.id))
    expect(state.cards.every((c) => c.passed || c.promoted)).toBe(true)
  })

  it('applies dispatcher actions and LLM promotion', () => {
    const state = applyEnvelopes(initialConsoleState(), recording.events)
    const actioned = [...state.cards, ...state.audit].filter((c) => c.action !== null)
    expect(actioned.map((c) => c.action?.action).sort()).toEqual(['acknowledge', 'assign', 'wrong_class'])
    const promoted = state.cards.filter((c) => c.promoted)
    expect(promoted.length).toBeGreaterThan(0)
    expect(promoted.every((c) => c.g < 1)).toBe(true)
  })

  it('takes the alpha change from queue.snapshot', () => {
    const state = applyEnvelopes(initialConsoleState(), recording.events)
    expect(state.alpha).toBe(0.1)
    expect(state.run?.status).toBe('stopped')
    expect(state.llm?.breaker).toBe('open')
    expect(state.snapshots).toBe(2)
    expect(state.incidents.length).toBeGreaterThan(0)
  })

  it('ignores envelopes it already applied', () => {
    const decided = recording.events.find((e) => e.event === 'message.decided') as SseEnvelope
    const once = applyEnvelope(initialConsoleState(), decided)
    expect(applyEnvelope(once, decided)).toBe(once)
  })

  it('applies all four connect-time state events, which share the run head id', () => {
    const pick = (name: SseEnvelope['event']) => recording.events.find((e) => e.event === name) as SseEnvelope
    const head = 42
    const connect = (['run.state', 'llm.state', 'queue.snapshot', 'guarantee.updated'] as const).map(
      (name) => ({ ...pick(name), id: head }) as SseEnvelope,
    )
    const state = applyEnvelopes(initialConsoleState(), connect)
    expect(state.lastEventId).toBe(head)
    expect(state.run).not.toBeNull()
    expect(state.llm).not.toBeNull()
    expect(state.guarantee).not.toBeNull()
    expect(state.snapshots).toBe(1)
  })

  it('links cards to incidents', () => {
    const state = applyEnvelopes(initialConsoleState(), recording.events)
    const linked = state.cards.filter((c) => c.incident_id !== null)
    expect(linked.length).toBeGreaterThan(0)
  })

  it('searches the messages below the line', () => {
    const state = foldUntil((e) => e.event === 'llm.state' && e.data.breaker === 'open')
    const word = state.below[0]?.text.split(' ')[0] ?? 'x'
    const hits = searchBelowLine(state, word.toUpperCase())
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((c) => c.text.toLowerCase().includes(word.toLowerCase()))).toBe(true)
    expect(searchBelowLine(state, '   ')).toEqual([])
  })
})
