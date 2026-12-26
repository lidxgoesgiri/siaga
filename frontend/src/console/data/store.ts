/*
  The console's view of a run, folded from SSE envelopes. The reducer is pure, so the live
  stream, the mock run and a recorded run all end in the same state. The client never computes
  the gate: it keeps what the server decided and only orders the cards for display.
*/
import type {
  ActionApplied,
  Alpha,
  Card,
  ClassCounts,
  Draft,
  Extraction,
  ExtractionDone,
  GuaranteeUpdated,
  GuardrailTightened,
  Incident,
  LlmState,
  MessageDecided,
  QueueSnapshot,
  Receipt,
  RunState,
  SseEnvelope,
} from '@/contract'
import { CONNECT_STATE_EVENTS } from '@/contract'
import { decodeEntities } from '@/shared/lib/entities'

/** How many below-the-line messages the client keeps for promotion and local search. */
export const BELOW_LINE_CACHE = 5000

export interface ConsoleState {
  run: RunState | null
  llm: LlmState | null
  alpha: Alpha | null
  /** The dispatcher queue, in display order: every card for which inQueue holds. */
  cards: Card[]
  /** Audit samples below the line, newest first. */
  audit: Card[]
  /** Other below-the-line messages this client saw, newest first, at most BELOW_LINE_CACHE. */
  below: Card[]
  summary: { total: number; by_class: ClassCounts }
  decided: number
  guarantee: GuaranteeUpdated | null
  incidents: Incident[]
  /** What the incident agent drafted, newest first. */
  drafts: Draft[]
  receipts: Record<string, Receipt>
  /** Id of the last envelope applied; the stream resumes after it. */
  lastEventId: number
  /** How many cards came as likely urgent, or became so, since the run began, for the live region. */
  arrivals: number
  /** How many queue.snapshot events were applied; a change marks an alpha re-sort. */
  snapshots: number
  /** Every step the shift-response guardrail took in this run, oldest first. */
  guardrail: GuardrailTightened[]
}

export const emptyClassCounts = (): ClassCounts => ({
  caution_and_advice: 0,
  displaced_people_and_evacuations: 0,
  infrastructure_and_utility_damage: 0,
  injured_or_dead_people: 0,
  missing_or_found_people: 0,
  not_humanitarian: 0,
  other_relevant_information: 0,
  requests_or_urgent_needs: 0,
  rescue_volunteering_or_donation_effort: 0,
  sympathy_and_support: 0,
})

export const initialConsoleState = (): ConsoleState => ({
  run: null,
  llm: null,
  alpha: null,
  cards: [],
  audit: [],
  below: [],
  summary: { total: 0, by_class: emptyClassCounts() },
  decided: 0,
  guarantee: null,
  incidents: [],
  drafts: [],
  receipts: {},
  lastEventId: 0,
  arrivals: 0,
  snapshots: 0,
  guardrail: [],
})

/** From this priority a card is called urgent (LIKELY_URGENT on the server). */
export const LIKELY_URGENT = 0.5

/**
 * How likely a card is urgent: its score s0. The LLM can only raise it, to LIKELY_URGENT, and so can a word of
 * distress in what a person sent. In a replayed post such a word is mostly news or a prayer, also when a
 * recorded run plays that post ("fallback").
 */
export function priority(card: Card): number {
  const cry = card.origin === 'live' && card.distress_word !== undefined
  const raised = card.promoted || card.extraction?.urgency === 'high' || cry
  return raised ? Math.max(card.s0, LIKELY_URGENT) : card.s0
}

export const isLikelyUrgent = (card: Card): boolean => priority(card) >= LIKELY_URGENT

/** People read it: it passed the gate, the LLM promoted it, it holds a word of distress, or someone acted on it. */
export const inQueue = (card: Card): boolean =>
  card.passed || card.promoted || card.distress_word !== undefined || card.action !== null

/** The reports a draft cites: what an approval assigns. */
export const citedIds = (draft: Draft): string[] =>
  draft.reports.filter((report) => report.quote !== null).map((report) => report.message_id)

/** A team has it, or it was no urgent message: an approved draft leaves such a report as it is. */
export const isSettled = (action: ActionApplied | null): boolean => action !== null && action.action !== 'acknowledge'

/** More likely a request for help than not. By s0 alone the first cards of a flood are news of its death toll. */
const asksForHelp = (card: Card): boolean => card.s1 >= LIKELY_URGENT

/** Queue order: requests for help, then priority from high to low, then oldest first, as the server orders a snapshot. */
export function compareCards(a: Card, b: Card): number {
  const byKey = Number(asksForHelp(b)) - Number(asksForHelp(a)) || priority(b) - priority(a)
  if (byKey !== 0) return byKey
  return a.received_at < b.received_at ? -1 : a.received_at > b.received_at ? 1 : 0
}

function insertSorted(cards: Card[], card: Card): Card[] {
  const next = cards.filter((c) => c.id !== card.id)
  let index = next.findIndex((c) => compareCards(card, c) < 0)
  if (index === -1) index = next.length
  next.splice(index, 0, card)
  return next
}

export function cardFromDecision(message: MessageDecided): Card {
  return {
    id: message.id,
    text: message.text,
    t: message.t,
    received_at: message.received_at,
    s0: message.s0,
    s1: message.s1,
    g: message.g,
    passed: message.passed,
    promoted: false,
    distress_word: message.distress_word,
    class: message.class,
    origin: message.origin,
    audit: message.audit,
    extraction: null,
    incident_id: null,
    action: null,
  }
}

export function extractionFrom(done: ExtractionDone): Extraction {
  return {
    status: done.status,
    needs: done.needs,
    location: done.location,
    people: done.people,
    urgency: done.urgency,
    contact: done.contact,
    summary: done.summary,
    origin: done.origin,
    model: done.model,
  }
}

const updateIn = (cards: Card[], id: string, update: (card: Card) => Card): Card[] => {
  const index = cards.findIndex((c) => c.id === id)
  if (index === -1) return cards
  const next = cards.slice()
  next[index] = update(cards[index] as Card)
  return next
}

function onDecided(state: ConsoleState, message: MessageDecided): ConsoleState {
  const card = cardFromDecision(message)
  const receipts = { ...state.receipts, [message.id]: message.receipt }
  const decided = state.decided + 1
  if (inQueue(card)) {
    return {
      ...state,
      receipts,
      decided,
      cards: insertSorted(state.cards, card),
      arrivals: state.arrivals + (isLikelyUrgent(card) ? 1 : 0),
    }
  }
  const summary = {
    total: state.summary.total + 1,
    by_class: { ...state.summary.by_class, [card.class]: state.summary.by_class[card.class] + 1 },
  }
  if (message.audit) {
    return { ...state, receipts, decided, summary, audit: [card, ...state.audit] }
  }
  return { ...state, receipts, decided, summary, below: [card, ...state.below].slice(0, BELOW_LINE_CACHE) }
}

function onExtraction(state: ConsoleState, done: ExtractionDone): ConsoleState {
  const extraction = extractionFrom(done)
  const withExtraction = (card: Card): Card => ({ ...card, extraction })
  const queued = state.cards.find((c) => c.id === done.id)
  if (queued) {
    const updated = { ...withExtraction(queued), promoted: queued.promoted || done.promoted }
    const raised = isLikelyUrgent(updated) && !isLikelyUrgent(queued)
    return { ...state, cards: insertSorted(state.cards, updated), arrivals: state.arrivals + (raised ? 1 : 0) }
  }
  const known = findBelow(state, done.id)
  if (!known) return state
  if (!done.promoted) {
    return {
      ...state,
      audit: updateIn(state.audit, done.id, withExtraction),
      below: updateIn(state.below, done.id, withExtraction),
    }
  }
  // The LLM moved a below-the-line message into the queue. Its scores stay as they were.
  const promoted: Card = { ...withExtraction(known), promoted: true }
  return { ...intoQueue(state, promoted), arrivals: state.arrivals + 1 }
}

/** A message below the line this client holds: an audit sample or one in the local cache. */
function findBelow(state: ConsoleState, id: string): Card | undefined {
  return state.audit.find((c) => c.id === id) ?? state.below.find((c) => c.id === id)
}

/** Moves a below-the-line message into the queue, so the summary no longer counts it. */
function intoQueue(state: ConsoleState, card: Card): ConsoleState {
  const summary = {
    total: Math.max(0, state.summary.total - 1),
    by_class: {
      ...state.summary.by_class,
      [card.class]: Math.max(0, state.summary.by_class[card.class] - 1),
    },
  }
  return {
    ...state,
    summary,
    audit: state.audit.filter((c) => c.id !== card.id),
    below: state.below.filter((c) => c.id !== card.id),
    cards: insertSorted(state.cards, card),
  }
}

function onIncident(state: ConsoleState, incident: Incident): ConsoleState {
  const ids = new Set(incident.message_ids)
  const link = (cards: Card[]) =>
    cards.some((c) => ids.has(c.id) && c.incident_id !== incident.id)
      ? cards.map((c) => (ids.has(c.id) ? { ...c, incident_id: incident.id } : c))
      : cards
  const index = state.incidents.findIndex((i) => i.id === incident.id)
  const incidents =
    index === -1
      ? [...state.incidents, incident]
      : state.incidents.map((i, n) => (n === index ? incident : i))
  return { ...state, incidents, cards: link(state.cards), audit: link(state.audit) }
}

/** Every event carries the whole draft. Ids are UUIDv7, so they sort by time. */
function onDraft(state: ConsoleState, draft: Draft): ConsoleState {
  const others = state.drafts.filter((d) => d.id !== draft.id)
  return { ...state, drafts: [draft, ...others].sort((a, b) => (a.id < b.id ? 1 : -1)) }
}

function onAction(state: ConsoleState, action: ActionApplied): ConsoleState {
  const apply = (card: Card): Card => ({ ...card, action })
  if (state.cards.some((c) => c.id === action.message_id)) {
    return { ...state, cards: updateIn(state.cards, action.message_id, apply) }
  }
  // An actioned message stays in the queue, as the server's next snapshot will have it.
  const known = findBelow(state, action.message_id)
  return known ? intoQueue(state, apply(known)) : state
}

function onSnapshot(state: ConsoleState, snapshot: QueueSnapshot): ConsoleState {
  const above = new Set(snapshot.cards.map((c) => c.id))
  const audit = new Set(snapshot.audit.map((c) => c.id))
  // Cards that fell below the line stay searchable in the local cache.
  const dropped = state.cards.filter((c) => !above.has(c.id) && !audit.has(c.id))
  const below = [...dropped, ...state.below.filter((c) => !above.has(c.id) && !audit.has(c.id))]
    .slice(0, BELOW_LINE_CACHE)
  return {
    ...state,
    alpha: snapshot.alpha,
    cards: [...snapshot.cards].sort(compareCards),
    audit: snapshot.audit,
    below,
    summary: snapshot.summary,
    decided: snapshot.decided,
    snapshots: state.snapshots + 1,
  }
}

/**
 * Applies one envelope. Envelopes below lastEventId are ignored (a resumed stream may repeat), and
 * so are envelopes at it, except the connect-time state events.
 */
// The connect-time state events replace state, so applying one again is harmless.
export function applyEnvelope(state: ConsoleState, envelope: SseEnvelope): ConsoleState {
  if (envelope.id < state.lastEventId) return state
  if (envelope.id === state.lastEventId && !CONNECT_STATE_EVENTS.has(envelope.event)) return state
  const next = reduceEvent(state, envelope)
  return { ...next, lastEventId: envelope.id }
}

function reduceEvent(state: ConsoleState, envelope: SseEnvelope): ConsoleState {
  switch (envelope.event) {
    case 'run.state':
      return { ...state, run: envelope.data }
    case 'llm.state':
      return { ...state, llm: envelope.data }
    case 'queue.snapshot':
      return onSnapshot(state, envelope.data)
    case 'message.decided':
      return onDecided(state, envelope.data)
    case 'extraction.done':
      return onExtraction(state, envelope.data)
    case 'incident.upserted':
      return onIncident(state, envelope.data)
    case 'guarantee.updated':
      return { ...state, guarantee: envelope.data, alpha: envelope.data.alpha }
    case 'action.applied':
      return onAction(state, envelope.data)
    case 'guardrail.tightened':
      // The queue.snapshot and guarantee.updated at the new alpha follow on the stream.
      return { ...state, guardrail: [...state.guardrail, envelope.data] }
    case 'draft.updated':
      return onDraft(state, envelope.data)
    case 'message.answered': {
      // Only a card of the queue takes an answer. It keeps its place there.
      const { id, text } = envelope.data
      return { ...state, cards: updateIn(state.cards, id, (card) => ({ ...card, text })) }
    }
  }
}

export function applyEnvelopes(state: ConsoleState, envelopes: readonly SseEnvelope[]): ConsoleState {
  return envelopes.reduce(applyEnvelope, state)
}

/** The run's incidents from GET /v1/runs/{id}/incidents, applied as if each came as incident.upserted. */
export function applyIncidents(state: ConsoleState, incidents: readonly Incident[]): ConsoleState {
  return incidents.reduce(onIncident, state)
}

/** The run's drafts from GET /v1/runs/{id}/drafts, applied as if each came as draft.updated. */
export function applyDrafts(state: ConsoleState, drafts: readonly Draft[]): ConsoleState {
  return drafts.reduce(onDraft, state)
}

/** Case-insensitive search of the below-the-line messages this client holds, newest first. */
export function searchBelowLine(state: ConsoleState, query: string, limit = 50): Card[] {
  const needle = query.trim().toLowerCase()
  if (needle === '') return []
  return [...state.audit, ...state.below]
    // Match what people read: "&" finds a post stored as "&amp;".
    .filter((c) => decodeEntities(c.text).toLowerCase().includes(needle))
    .sort((a, b) => (a.received_at < b.received_at ? 1 : -1))
    .slice(0, limit)
}
