/*
  One interface for every way the console gets a run: the live SSE stream, the mock run built
  from the fixtures (development and tests only) and a recorded run (the fallback). The console
  code above this line does not know which one it talks to.
*/
import type {
  ActionApplied,
  ActionRequest,
  Alpha,
  AlphaOption,
  Card,
  Draft,
  DraftDecision,
  Incident,
  Receipt,
  SetLlm,
  SseEnvelope,
  SummaryPage,
  TeamKeys,
} from '@/contract'
import { plural } from '../format'

export type SourceKind = 'live' | 'mock' | 'recorded'

export type ConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'closed'

export interface RunSourceListener {
  /** Envelopes in stream order. A source may deliver several at once. */
  onEvents: (envelopes: SseEnvelope[]) => void
  onStatus: (status: ConnectionStatus) => void
  /** A new connection without Last-Event-ID starts over at a fresh snapshot: forget the last id. */
  onResync?: () => void
  /** The run's incidents from GET /incidents, to merge as if each came as incident.upserted. */
  onIncidents?: (incidents: Incident[]) => void
  /** The run's drafts from GET /drafts, to merge as if each came as draft.updated. */
  onDrafts?: (drafts: Draft[]) => void
}

export interface RunInfo {
  runId: string
  eventId: string
  eventName: string
  alphaOptions: AlphaOption[]
  /** Speed-up over the event's original timing. */
  speed: number
  /** The shift-response guardrail is on; absent when the source has none (mock and recorded runs). */
  autoGuardrail?: boolean
  /** Opens the page where people outside the console report to this run; only a live run has one. */
  reportKey?: string
  /** Each opens the page where a team sees what is assigned to it; only a live run has them. */
  teamKeys?: TeamKeys
}

/** A draft of a recorded run, and when it was ready to decide, in milliseconds from the start of the recording. */
export interface TourStop {
  id: string
  at: number
}

/** The drafts that the guided tour of a recorded run stops at. */
export interface TourStops {
  /** The first one of the model that raises no question and is one team's work, or else the first one. */
  first: TourStop
  /** The first one that came back from the check or the second agent and was then written again, with the reason. */
  returned: (TourStop & { reason: string }) | null
  /** The recording has a second agent. */
  reviewed: boolean
  /** How many drafts that agent sent back. */
  objected: number
}

/** What a run of the visitor's own messages has that a replay has not. */
export interface OwnMessages {
  /** How many messages the run started with. */
  imported: number
  /** Those messages in their order, and whether they were marked as urgent before. */
  list: readonly { id: string; text: string; urgent: boolean }[]
  /** Where towns are looked up; without a country no message gets a place. */
  country: string | null
  /** Adds messages; resolves to how many of them the run had not seen. */
  add: (messages: string[]) => Promise<number>
  /** Every message below the line, from the server: this view may have missed some. */
  below: () => Promise<Card[]>
}

export interface RunSource {
  readonly kind: SourceKind
  readonly info: RunInfo
  /** Set when the run sorts the visitor's own messages and replays nothing. */
  readonly own?: OwnMessages
  /** Set in a recorded run with a draft of the model: where its guided tour stops. */
  readonly tour?: TourStops
  /** The "Try a message" box needs the live server; the reason is shown when it is off. */
  readonly tryMessageDisabledReason: string | null
  /** Starts delivering events. Returns a function that disconnects. */
  connect: (listener: RunSourceListener) => () => void
  play: () => Promise<void>
  pause: () => Promise<void>
  stop: () => Promise<void>
  setSpeed: (speed: number) => Promise<void>
  /** Jumps ahead to a moment of a recorded run, never back. */
  skipTo?: (at: number) => void
  setAlpha: (alpha: Alpha) => Promise<void>
  setLlm: (mode: SetLlm['mode']) => Promise<void>
  /** Turns the shift-response guardrail on or off; resolves to its new state. Null without a server. */
  setGuardrail: ((auto: boolean) => Promise<boolean>) | null
  applyAction: (messageId: string, action: ActionRequest) => Promise<void>
  /** Approves a draft of the incident agent, for the team it names or another one, or dismisses it. */
  decideDraft: (draftId: string, decision: DraftDecision) => Promise<void>
  /** Puts the agents back on duty, with an empty record. */
  recallAgents: () => Promise<void>
  /** Sends a message to the gate; resolves to its id, which its card on the stream carries. */
  tryMessage: (text: string) => Promise<string>
  /** Server-side search of the summary, a page at a time; null means search the client's own cache. */
  searchSummary: ((query: string, cursor?: string) => Promise<SummaryPage>) | null
  /** Fetches a receipt the stream did not carry (cards from a snapshot); null when unavailable. */
  fetchReceipt: ((messageId: string) => Promise<Receipt>) | null
  /** Fetches the log that the server keeps of the run, as it was sealed; a recorded run brings the one it got. */
  readonly sealedLog?: () => Promise<string>
}

/** Replay speeds offered in the console, within the API's 1× to 600× range. */
export const SPEEDS = [1, 10, 60, 150, 300, 600] as const

/** The replay offered first: in its opening half minute at 300×, urgent reports gather at four places for the agent. */
export const FEATURED_EVENT = 'kerala_floods_2018'

/** The event of a run that replays nothing and sorts the visitor's own messages. */
export const OWN_MESSAGES = 'own_messages'

/** A key unique per intended action, for the Idempotency-Key header. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/** An action as the server answers it, taken now. */
export function appliedAction(messageId: string, request: ActionRequest): ActionApplied {
  return {
    id: newIdempotencyKey(),
    message_id: messageId,
    action: request.action,
    role: request.action === 'assign' ? request.role : null,
    class: request.action === 'wrong_class' ? request.class : null,
    at: new Date().toISOString(),
  }
}

/** A draft as the server answers its decision, taken now. An approval says how many reports it assigned. */
export function decidedDraft(draft: Draft, decision: DraftDecision, assigned: number): Draft {
  const at = new Date().toISOString()
  if (decision.decision === 'dismiss') {
    const steps = [...draft.steps, { at, kind: 'dismissed' as const, text: 'Dismissed.' }]
    return { ...draft, status: 'dismissed', steps, decided_at: at }
  }
  const { role } = decision
  const text = `Approved: ${plural(assigned, 'report')} assigned to the ${role === 'sar' ? 'SAR' : role} team.`
  return { ...draft, status: 'approved', team: role, steps: [...draft.steps, { at, kind: 'approved', text }], decided_at: at }
}
