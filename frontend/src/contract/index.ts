// Types of the Siaga contracts in contracts/schemas/. generated.ts comes from `pnpm gen:contract`;
// this file adds what the schemas cannot say per event: which payload goes with which SSE event
// name, and how a recorded run is laid out.
import type {
  ActionApplied,
  Draft,
  ExtractionDone,
  GuaranteeUpdated,
  GuardrailTightened,
  Incident,
  LlmState,
  MessageAnswered,
  MessageDecided,
  QueueSnapshot,
  RecordingHeader,
  RunState,
} from './generated'

export type * from './generated'

/** Payload of each event of `GET /v1/runs/{run_id}/stream` (contracts/asyncapi.yaml). */
export type SseEventMap = {
  'run.state': RunState
  'queue.snapshot': QueueSnapshot
  'message.decided': MessageDecided
  'extraction.done': ExtractionDone
  'incident.upserted': Incident
  'guarantee.updated': GuaranteeUpdated
  'llm.state': LlmState
  'action.applied': ActionApplied
  'guardrail.tightened': GuardrailTightened
  'draft.updated': Draft
  'message.answered': MessageAnswered
}

export type SseEventName = keyof SseEventMap

/** Every event name, in the order of contracts/schemas/sse/envelope.schema.json. */
export const SSE_EVENT_NAMES = [
  'run.state',
  'queue.snapshot',
  'message.decided',
  'extraction.done',
  'incident.upserted',
  'guarantee.updated',
  'llm.state',
  'action.applied',
  'guardrail.tightened',
  'draft.updated',
  'message.answered',
] as const satisfies readonly SseEventName[]

export const isSseEventName = (value: string): value is SseEventName =>
  (SSE_EVENT_NAMES as readonly string[]).includes(value)

/** One stream event with its sequence id: a line of a recorded run (sse/envelope.schema.json). */
export type SseEnvelope = {
  [E in SseEventName]: {
    /** The SSE `id` field; increases by one per event within a run. */
    id: number
    event: E
    data: SseEventMap[E]
    /** Milliseconds since the recording started; only present in recordings. */
    at_ms?: number
  }
}[SseEventName]

/** A recorded run (`*.ndjson`): a header line, then one envelope per line. */
export type Recording = {
  header: RecordingHeader
  events: SseEnvelope[]
}

/**
 * The four events a stream starts with. They describe the state at the run's latest id and carry
 * that id without being added to the run log, so they may repeat the previous id (asyncapi.yaml).
 */
export const CONNECT_STATE_EVENTS: ReadonlySet<SseEventName> = new Set([
  'run.state',
  'llm.state',
  'queue.snapshot',
  'guarantee.updated',
])

/**
 * Splits a recorded run into its header and events. Checks the layout (header kind, known event
 * names, ids that never decrease and repeat only for connect-time state events) but not every
 * payload field: committed recordings are validated against the schemas by
 * contracts/tools/validate.py.
 */
export const parseRecording = (text: string): Recording => {
  const [first, ...rest] = text.split('\n').filter((line) => line.trim() !== '')
  if (first === undefined) throw new Error('recording is empty')
  const header = JSON.parse(first) as RecordingHeader
  if (header.kind !== 'recording') throw new Error('line 1 is not a recording header')

  let lastId = 0
  const events = rest.map((line, index) => {
    const envelope = JSON.parse(line) as { id: unknown; event: unknown }
    const lineNumber = index + 2
    if (typeof envelope.event !== 'string' || !isSseEventName(envelope.event)) {
      throw new Error(`line ${lineNumber}: unknown event ${JSON.stringify(envelope.event)}`)
    }
    const repeatsOk = envelope.id === lastId && CONNECT_STATE_EVENTS.has(envelope.event)
    if (typeof envelope.id !== 'number' || (envelope.id <= lastId && !repeatsOk)) {
      throw new Error(`line ${lineNumber}: id ${JSON.stringify(envelope.id)} does not increase`)
    }
    lastId = envelope.id
    return envelope as SseEnvelope
  })
  return { header, events }
}
