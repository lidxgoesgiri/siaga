/*
  Plays a recorded run (`*.ndjson`, contracts/schemas/sse/envelope.schema.json) through the same
  interface as the live stream. Two uses:

  - "recorded": the fallback when the API cannot run a replay, with a guided tour. Every card is
    relabelled "fallback"; the dial and the LLM switch are off. What the viewer decides on cards and
    drafts stays in the browser.
  - "mock": development and tests, from contracts/fixtures/sse/mock-run.ndjson. It also stands in
    for the server's side of the controls (dial, actions, LLM switch), using the calibration
    entries of the run's alpha options as the server would. The UI itself never computes the gate.
*/
import type {
  ActionRequest,
  AgentsRecord,
  Alpha,
  AlphaOption,
  Card,
  DemoRole,
  DraftDecision,
  GuaranteeUpdated,
  LlmState,
  MessageDecided,
  Need,
  Recording,
  SetLlm,
  SseEnvelope,
  SseEventMap,
  SseEventName,
} from '@/contract'
import { FEWEST_CORRECTIONS } from '@/shared/lib/agents-record'
import { STEP_ACTOR } from '@/shared/lib/labels'
import { placesApart } from '../queue/places-apart'
import { applyEnvelope, citedIds, initialConsoleState, inQueue, isLikelyUrgent, isSettled, type ConsoleState } from './store'
import { appliedAction, decidedDraft, type RunInfo, type RunSource, type RunSourceListener, type TourStops } from './source'

export interface RecordingSourceOptions {
  kind: 'mock' | 'recorded'
  recording: Recording
  info: RunInfo
  /** Extra time compression on top of the replay speed, for tests. Default 1. */
  rate?: number
}

type Thresholds = { tau0: number | null; tau1: number | null }

/** Thresholds of the certifiable guarantees at an alpha; an inactive guarantee has null. */
export function thresholdsAt(options: readonly AlphaOption[], alpha: Alpha): Thresholds {
  const option = options.find((o) => o.alpha === alpha)
  const tau = (score: 's0' | 's1') => {
    const entry = option?.entries.find((e) => e.score === score)
    return entry?.certifiable ? entry.tau : null
  }
  return { tau0: tau('s0'), tau1: tau('s1') }
}

/** The server's gate value: g = max(s0/tau0, s1/tau1) over the active guarantees. */
export function gateValue(s0: number, s1: number, { tau0, tau1 }: Thresholds): number {
  const parts = [tau0 === null ? 0 : s0 / tau0, tau1 === null ? 0 : s1 / tau1]
  return Math.max(...parts)
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6

const NEW_RECORD: AgentsRecord = { on_duty: true, decided: 0, corrected: 0 }

/** Whose work a need is, as the server shares it out (team_for). All others are for logistics. */
const TEAM_OF: Partial<Record<Need, DemoRole>> = { rescue: 'sar', evacuation: 'sar', missing_person: 'sar', medical: 'medical' }

/** The drafts that are worth a stop: what the tour says about them holds for any recording that has them. */
function tourStops(events: Recording['events']): TourStops | undefined {
  const ready = events.flatMap((e) =>
    e.event === 'draft.updated' && e.data.status === 'ready' && e.data.author === 'agent' ? [{ at: e.at_ms ?? 0, ...e.data }] : [],
  )
  const clear = ready.filter(
    (d) => !d.objection && placesApart(d.summary ?? '', d.reports.flatMap((r) => r.quote ?? [])).length === 0,
  )
  const oneJob = clear.find((d) => d.needs.every((need) => (TEAM_OF[need] ?? 'logistics') === d.team))
  const first = oneJob ?? clear[0] ?? ready[0]
  // The objection of a draft that was never written again stands on the draft itself.
  const [returned = null] = ready.flatMap(({ id, at, objection, steps }) => {
    const back = steps.find((s) => s.kind === 'sent_back' || s.kind === 'objected')
    return back && !objection ? [{ id, at, reason: back.text }] : []
  })
  const reviewed = ready.some((d) => d.steps.some((s) => STEP_ACTOR[s.kind] === 'Reviewer'))
  const objected = ready.filter((d) => d.steps.some((s) => s.kind === 'objected')).length
  return first && { first: { id: first.id, at: first.at }, returned, reviewed, objected }
}

export function createRecordingSource(options: RecordingSourceOptions): RunSource {
  const { kind, recording, info } = options
  const rate = options.rate ?? 1
  const interactive = kind === 'mock'
  const recordedSpeed = recording.header.speed
  const events = recording.events
  const length = events.at(-1)?.at_ms ?? 0

  let listener: RunSourceListener | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  let cursor = 0
  /** Position in recording time (ms) and the wall clock when it was taken. */
  let position = 0
  let positionAt = 0
  let playing = false
  let stopped = false
  let speed = info.speed
  let seq = 0
  let shadow: ConsoleState = initialConsoleState()
  /** The alpha the operator chose in the mock; null follows the recording. */
  let alpha: Alpha | null = null
  let llmDown = false
  // shortcut: the viewer's answers alone, add those in the recording when one has any
  let agents = NEW_RECORD
  /** Urgent reports the viewer has dealt with. The recording does not know, and counts them on. */
  const dealt = new Set<string>()

  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now())
  const factor = () => (speed / recordedSpeed) * rate

  function emit(batch: SseEnvelope[]) {
    if (batch.length === 0) return
    for (const envelope of batch) shadow = applyEnvelope(shadow, envelope)
    listener?.onEvents(batch)
  }

  function envelope<E extends SseEventName>(event: E, data: SseEventMap[E]): SseEnvelope {
    seq += 1
    return { id: seq, event, data } as SseEnvelope
  }

  /** A recorded run is played to its own end, which may be only the start of its event. */
  function progressOf(event: number): number {
    return kind === 'recorded' && length > 0 ? Math.min(1, currentPosition() / length) : event
  }

  function runState(status = stopped ? ('stopped' as const) : playing ? ('playing' as const) : ('paused' as const)): SseEnvelope {
    return envelope('run.state', { status, speed, progress: progressOf(shadow.run?.progress ?? 0), agents })
  }

  /** Rewrites a recorded envelope for this playback. Returns null to drop it. */
  function transform(original: SseEnvelope): SseEnvelope | null {
    switch (original.event) {
      case 'run.state': {
        // The viewer owns play and pause here; a recorded pause would stall the playback.
        let { status } = original.data
        if (status === 'paused') return null
        if (status === 'stopped') {
          stopped = true
          playing = false
        } else if (!playing) status = 'paused'
        return envelope('run.state', { ...original.data, status, speed, progress: progressOf(original.data.progress), agents })
      }
      case 'message.decided': {
        let data: MessageDecided = original.data
        if (kind === 'recorded') data = { ...data, origin: 'fallback' }
        if (interactive && alpha !== null && alpha !== data.receipt.alpha) data = regate(data, alpha)
        return envelope('message.decided', data)
      }
      case 'extraction.done': {
        let data = original.data
        if (kind === 'recorded') data = { ...data, origin: 'fallback' }
        if (interactive && llmDown) {
          data = {
            ...data,
            status: 'breaker',
            needs: [],
            location: null,
            people: null,
            urgency: null,
            contact: null,
            summary: null,
            model: null,
            promoted: false,
          }
        }
        return envelope('extraction.done', data)
      }
      case 'queue.snapshot': {
        if (interactive) alpha = original.data.alpha
        const relabel = (card: Card): Card => (kind === 'recorded' ? { ...card, origin: 'fallback' } : card)
        return envelope('queue.snapshot', {
          ...original.data,
          cards: original.data.cards.map(relabel),
          audit: original.data.audit.map(relabel),
        })
      }
      case 'guarantee.updated':
        if (interactive && alpha !== null && alpha !== original.data.alpha) {
          return envelope('guarantee.updated', guaranteeAt(original.data, alpha))
        }
        return envelope('guarantee.updated', original.data)
      case 'llm.state':
        if (interactive) llmDown = original.data.mode === 'simulated_down'
        return envelope('llm.state', original.data)
      case 'incident.upserted': {
        const { data } = original
        const done = data.message_ids.filter((id) => dealt.has(id)).length
        return envelope('incident.upserted', { ...data, open_urgent: Math.max(0, data.open_urgent - done) })
      }
      case 'draft.updated': {
        const { data } = original
        return envelope('draft.updated', kind === 'recorded' && data.origin ? { ...data, origin: 'fallback' } : data)
      }
      default:
        return envelope(original.event, original.data as never)
    }
  }

  function regate(message: MessageDecided, at: Alpha): MessageDecided {
    const thresholds = thresholdsAt(info.alphaOptions, at)
    const g = round6(gateValue(message.s0, message.s1, thresholds))
    const passed = g >= 1
    return {
      ...message,
      g,
      passed,
      audit: passed ? false : message.audit,
      receipt: {
        ...message.receipt,
        alpha: at,
        tau0: thresholds.tau0,
        tau1: thresholds.tau1,
        g,
        passed,
      },
    }
  }

  /** The guarantee panel at another alpha: calibration from the run's options, no running estimate. */
  function guaranteeAt(base: GuaranteeUpdated, at: Alpha, queued?: number): GuaranteeUpdated {
    const option = info.alphaOptions.find((o) => o.alpha === at)
    const counts =
      queued === undefined
        ? {}
        : { queued, read_share: base.decided > 0 ? round6(queued / base.decided) : null }
    return {
      ...base,
      ...counts,
      alpha: at,
      guarantees: base.guarantees.map((g) => {
        const entry = option?.entries.find((e) => e.score === g.score)
        return {
          ...g,
          alpha: at,
          active: entry?.certifiable ?? false,
          n: entry?.n ?? g.n,
          k: entry?.k ?? null,
          tau: entry?.tau ?? null,
          ucb: entry?.ucb ?? null,
          running_n: 0,
          running_missed: 0,
          fnr_running: null,
          fnr_lcb: null,
          fnr_ucb: null,
          alarm: false,
        }
      }),
    }
  }

  function currentPosition(): number {
    return playing ? position + (now() - positionAt) * factor() : position
  }

  function schedule() {
    clearTimeout(timer)
    if (!playing || stopped) return
    const next = events[cursor]
    if (next === undefined) {
      playing = false
      stopped = true
      emit([runState('stopped')])
      return
    }
    const wait = Math.max(0, ((next.at_ms ?? 0) - currentPosition()) / factor())
    timer = setTimeout(tick, wait)
  }

  function tick() {
    position = currentPosition()
    positionAt = now()
    const batch: SseEnvelope[] = []
    while (cursor < events.length && (events[cursor]?.at_ms ?? 0) <= position + 0.5) {
      const original = events[cursor] as SseEnvelope
      cursor += 1
      const next = transform(original)
      if (next) batch.push(next)
      if (stopped) break
    }
    emit(batch)
    schedule()
  }

  function setPlaying(next: boolean) {
    position = currentPosition()
    positionAt = now()
    playing = next
  }

  function requireInteractive(what: string) {
    if (!interactive) throw new Error(`${what} is not available in a recorded run.`)
  }

  const source: RunSource = {
    kind,
    info,
    tour: kind === 'recorded' ? tourStops(events) : undefined,
    tryMessageDisabledReason: interactive
      ? 'The mock run has no classifier; trying a message needs the live server.'
      : 'Trying a message needs the live server; a recorded run cannot gate new text.',
    connect(next) {
      listener = next
      next.onStatus('open')
      setPlaying(true)
      tick()
      return () => {
        clearTimeout(timer)
        playing = false
        listener?.onStatus('closed')
        listener = null
      }
    },
    async play() {
      if (stopped || playing) return
      setPlaying(true)
      emit([runState('playing')])
      schedule()
    },
    async pause() {
      if (stopped || !playing) return
      setPlaying(false)
      clearTimeout(timer)
      emit([runState('paused')])
    },
    async stop() {
      if (stopped) return
      setPlaying(false)
      stopped = true
      clearTimeout(timer)
      emit([runState('stopped')])
    },
    async setSpeed(next) {
      position = currentPosition()
      positionAt = now()
      speed = next
      emit([runState()])
      schedule()
    },
    skipTo(at) {
      if (stopped || at <= currentPosition()) return
      position = at
      positionAt = now()
      tick()
    },
    async setAlpha(next) {
      requireInteractive('The alpha dial')
      const option = info.alphaOptions.find((o) => o.alpha === next)
      if (!option?.selectable) throw new Error(option?.reason ?? 'This alpha cannot be certified.')
      alpha = next
      emit(resnapshot(next))
    },
    // The guardrail acts on the server's live evidence; a recording has none to act on.
    setGuardrail: null,
    async setLlm(mode: SetLlm['mode']) {
      requireInteractive('The LLM switch')
      llmDown = mode === 'simulated_down'
      const previous = shadow.llm
      const state: LlmState = {
        mode,
        breaker: llmDown ? 'open' : 'closed',
        reason: llmDown ? 'simulated' : null,
        quota_left: previous?.quota_left ?? null,
        resets_at: previous?.resets_at ?? null,
      }
      emit([envelope('llm.state', state)])
    },
    async applyAction(messageId: string, action: ActionRequest) {
      const card = [...shadow.cards, ...shadow.audit, ...shadow.below].find((c) => c.id === messageId)
      if (!card) throw new Error('This card is no longer in the queue.')
      const batch: SseEnvelope[] = [envelope('action.applied', appliedAction(messageId, action))]
      const incident = shadow.incidents.find((i) => i.message_ids.includes(messageId))
      const urgent = inQueue(card) && isLikelyUrgent(card) && card.action === null && action.action !== 'wrong_class'
      if (urgent) dealt.add(messageId)
      if (incident && urgent) {
        const open_urgent = Math.max(0, incident.open_urgent - 1)
        batch.push(envelope('incident.upserted', { ...incident, open_urgent }))
      }
      emit(batch)
    },
    async decideDraft(draftId: string, decision: DraftDecision) {
      const draft = shadow.drafts.find((d) => d.id === draftId)
      if (draft?.status !== 'ready') throw new Error('the draft has been decided already')
      const known = new Map([...shadow.cards, ...shadow.audit, ...shadow.below].map((c) => [c.id, c]))
      const open = citedIds(draft).filter((id) => known.has(id) && !isSettled(known.get(id)!.action))
      if (decision.decision === 'approve') {
        for (const id of open) await source.applyAction(id, { action: 'assign', role: decision.role })
      }
      emit([envelope('draft.updated', decidedDraft(draft, decision, open.length))])
      if (draft.author !== 'agent' || draft.objection) return
      const kept = decision.decision === 'approve' && decision.role === draft.team
      const [decided, corrected] = [agents.decided + 1, agents.corrected + (kept ? 0 : 1)]
      agents = { on_duty: agents.on_duty && !(corrected >= (FEWEST_CORRECTIONS[decided] ?? Infinity)), decided, corrected }
      emit([runState()])
    },
    async recallAgents() {
      agents = NEW_RECORD
      emit([runState()])
    },
    async tryMessage() {
      throw new Error(source.tryMessageDisabledReason ?? 'Not available.')
    },
    searchSummary: null,
    fetchReceipt: null,
  }

  /** What the server sends after an alpha change: a fresh snapshot and the guarantee panel. */
  function resnapshot(at: Alpha): SseEnvelope[] {
    const thresholds = thresholdsAt(info.alphaOptions, at)
    const known = [...shadow.cards, ...shadow.audit, ...shadow.below]
    const regated = known.map((card): Card => {
      if (card.action !== null && (card.passed || card.promoted)) return card
      const g = round6(gateValue(card.s0, card.s1, thresholds))
      return { ...card, g, passed: g >= 1 }
    })
    const queued = regated.filter(inQueue)
    const rest = regated.filter((c) => !inQueue(c))
    const by_class = { ...shadow.summary.by_class }
    for (const key of Object.keys(by_class) as (keyof typeof by_class)[]) by_class[key] = 0
    for (const card of rest) by_class[card.class] += 1
    const batch: SseEnvelope[] = [
      envelope('queue.snapshot', {
        alpha: at,
        cards: queued,
        audit: rest.filter((c) => c.audit),
        summary: { total: rest.length, by_class },
        decided: shadow.decided,
      }),
    ]
    if (shadow.guarantee) batch.push(envelope('guarantee.updated', guaranteeAt(shadow.guarantee, at, queued.length)))
    return batch
  }

  return source
}
