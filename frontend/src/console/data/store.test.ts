import { describe, expect, it } from 'vitest'
import draftsFixture from '@fixtures/api/drafts.json'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import { parseRecording, type ActionApplied, type Card, type DraftList, type Incident, type SseEnvelope } from '@/contract'
import {
  applyEnvelope,
  applyDrafts,
  applyEnvelopes,
  applyIncidents,
  compareCards,
  inQueue,
  initialConsoleState,
  priority,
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
    expect(state.cards.every(inQueue)).toBe(true)
  })

  it('puts what the sender of a report answers onto its card, where it stands', () => {
    const state = foldUntil((e) => e.event === 'action.applied')
    const [first, second] = state.cards as [Card, Card]
    const data = { id: second.id, text: `${second.text}\nWhere: Dickinson` }
    const { cards } = applyEnvelope(state, { id: state.lastEventId + 1, event: 'message.answered', data })
    expect(cards.slice(0, 2)).toEqual([first, { ...second, text: data.text }])
  })

  const card = (id: string, more: Partial<Card>): Card => ({
    ...(foldUntil((e) => e.event === 'action.applied').cards[0] as Card),
    extraction: null,
    id,
    ...more,
  })

  it('puts a likely request for help above news the model is surer of', () => {
    const cards = [
      card('news of the death toll', { s0: 1, s1: 0 }),
      card('request', { s0: 0.6, s1: 0.5 }),
      card('surer request', { s0: 0.9, s1: 0.9 }),
    ]
    expect(cards.sort(compareCards).map((c) => c.id)).toEqual(['surer request', 'request', 'news of the death toll'])
  })

  it('puts the likeliest urgent card first, and lets the LLM only raise one', () => {
    const read = (urgency: 'low' | 'high') => ({ urgency }) as Card['extraction']
    const cards = [
      card('far past the line', { s0: 0.2, g: 9 }),
      card('raised by the LLM', { s0: 0.1, g: 1.5, extraction: read('high') }),
      card('likeliest', { s0: 0.9, g: 2 }),
      card('not lowered by the LLM', { s0: 0.7, g: 3, extraction: read('low') }),
    ]
    expect(cards.sort(compareCards).map((c) => c.id)).toEqual([
      'likeliest',
      'not lowered by the LLM',
      'raised by the LLM',
      'far past the line',
    ])
  })

  it('raises what a person sent by a word of distress, and no replayed post', () => {
    const raised = (more: Partial<Card>) => priority(card('any', { s0: 0.1, distress_word: 'trapped', ...more }))
    expect(raised({ origin: 'live' })).toBe(0.5)
    expect(raised({ origin: 'live', s0: 0.9 })).toBe(0.9)
    expect(raised({ origin: 'live', distress_word: undefined })).toBe(0.1)
    expect(raised({ origin: 'replay' })).toBe(0.1)
  })

  it('queues a message below the line that holds a word of distress', () => {
    const below = recording.events.find((e) => e.event === 'message.decided' && !e.data.passed && !e.data.audit && !e.data.distress_word) as SseEnvelope
    const decided = { ...below, data: { ...below.data, distress_word: 'trapped' } } as SseEnvelope
    const state = applyEnvelope(initialConsoleState(), decided)
    expect(state.cards.map((c) => c.distress_word)).toEqual(['trapped'])
    expect(state.summary.total).toBe(0)
    expect(state.below).toEqual([])
  })

  it('counts an arrival when a card is, or becomes, likely urgent', () => {
    const passed = recording.events.filter((e) => e.event === 'message.decided' && e.data.passed)
    const likely = passed.find((e) => (e.data as { s0: number }).s0 >= 0.5) as SseEnvelope
    const check = passed.find((e) => (e.data as { s0: number }).s0 < 0.5) as SseEnvelope
    const done = recording.events.find((e) => e.event === 'extraction.done') as SseEnvelope
    const arrivals = (...events: SseEnvelope[]) =>
      applyEnvelopes(initialConsoleState(), events.map((e, i) => ({ ...e, id: i + 1 }) as SseEnvelope)).arrivals
    expect(arrivals(check)).toBe(0)
    expect(arrivals(check, likely)).toBe(1)
    const high = { ...done, data: { ...done.data, id: (check.data as { id: string }).id, urgency: 'high', promoted: false } } as SseEnvelope
    expect(arrivals(check, high)).toBe(1)
    expect(arrivals(check, high, high)).toBe(1)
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

  it('keeps an actioned message in the queue, as the server does', () => {
    const before = foldUntil((e) => e.event === 'llm.state' && e.data.breaker === 'open')
    const act = (state: ConsoleState, card: Card, data: Partial<ActionApplied>): ConsoleState =>
      applyEnvelope(state, {
        id: state.lastEventId + 1,
        event: 'action.applied',
        data: { id: `a-${card.id}`, message_id: card.id, action: 'acknowledge', role: null, class: null, at: '2026-12-05T09:01:00Z', ...data },
      })
    const audit = before.audit[0] as Card
    const below = before.below[0] as Card
    const once = act(before, audit, { action: 'wrong_class', class: 'caution_and_advice' })
    const state = act(once, below, {})

    for (const card of [audit, below]) {
      expect(state.cards.find((c) => c.id === card.id)?.action).not.toBeNull()
      expect([...state.audit, ...state.below].some((c) => c.id === card.id)).toBe(false)
    }
    const by_class = { ...before.summary.by_class }
    by_class[audit.class] -= 1
    by_class[below.class] -= 1
    expect(state.summary).toEqual({ total: before.summary.total - 2, by_class })
    expect(state.cards.map((c) => c.id)).toEqual([...state.cards].sort(compareCards).map((c) => c.id))
    // Not a new urgent message: the live region stays quiet.
    expect(state.arrivals).toBe(before.arrivals)
  })

  it('merges the incidents from GET /incidents like incident.upserted', () => {
    const full = applyEnvelopes(initialConsoleState(), recording.events)
    const [first, second] = full.incidents as [Incident, Incident]
    // A resync after a long gap: the cards came back with the snapshot, the incidents did not.
    const resynced = { ...full, incidents: [first], cards: full.cards.map((c) => ({ ...c, incident_id: null })) }
    const updated = { ...first, open_urgent: 0 }
    const state = applyIncidents(resynced, [updated, second])
    expect(state.incidents).toEqual([updated, second])
    const linked = state.cards.filter((c) => second.message_ids.includes(c.id))
    expect(linked.length).toBeGreaterThan(0)
    expect(linked.every((c) => c.incident_id === second.id)).toBe(true)
    expect(applyIncidents(state, [])).toBe(state)
  })

  it('links cards to incidents', () => {
    const state = applyEnvelopes(initialConsoleState(), recording.events)
    const linked = state.cards.filter((c) => c.incident_id !== null)
    expect(linked.length).toBeGreaterThan(0)
  })

  it('keeps the last version of every draft, the newest draft first', () => {
    const state = applyEnvelopes(initialConsoleState(), recording.events)
    expect(state.drafts).toEqual((draftsFixture.examples[0] as DraftList).drafts)
    expect(recording.events.filter((e) => e.event === 'draft.updated').length).toBeGreaterThan(state.drafts.length)
    // The same list from GET /drafts, in any order, changes nothing.
    expect(applyDrafts(state, [...state.drafts].reverse()).drafts).toEqual(state.drafts)
    expect(applyDrafts(initialConsoleState(), [...state.drafts].reverse()).drafts).toEqual(state.drafts)
  })

  it('searches the messages below the line', () => {
    const state = foldUntil((e) => e.event === 'llm.state' && e.data.breaker === 'open')
    const word = state.below[0]?.text.split(' ')[0] ?? 'x'
    const hits = searchBelowLine(state, word.toUpperCase())
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.every((c) => c.text.toLowerCase().includes(word.toLowerCase()))).toBe(true)
    expect(searchBelowLine(state, '   ')).toEqual([])
  })

  it('keeps every guardrail step', () => {
    const step = (id: number, from: 0.1 | 0.05, to: 0.05 | 0.02): SseEnvelope => ({
      id,
      event: 'guardrail.tightened',
      data: { score: 's0', from, to, running_n: 239, running_missed: 54, fnr_lcb: 0.14, at: '2026-12-05T09:00:45.000Z' },
    })
    const state = applyEnvelopes(initialConsoleState(), [step(1, 0.1, 0.05), step(2, 0.05, 0.02)])
    expect(state.guardrail.map((g) => g.to)).toEqual([0.05, 0.02])
    expect(applyEnvelope(state, step(2, 0.05, 0.02))).toBe(state)
  })
})
