import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import mockRunText from '@fixtures/sse/mock-run.ndjson?raw'
import eventsFixture from '@fixtures/api/events.json'
import { parseRecording, type EventList, type SseEnvelope } from '@/contract'
import { FEWEST_CORRECTIONS } from '@/shared/lib/agents-record'
import { createRecordingSource, gateValue, thresholdsAt } from './recording-source'
import type { ConnectionStatus } from './source'
import { applyEnvelopes, initialConsoleState, isLikelyUrgent } from './store'

const recording = parseRecording(mockRunText)
const event = (eventsFixture.examples[0] as EventList).events[0]!
const info = {
  runId: recording.header.run_id,
  eventId: event.id,
  eventName: event.name,
  alphaOptions: event.alpha_options,
  speed: recording.header.speed,
}
const lastAt = recording.events.at(-1)?.at_ms ?? 0

function start(kind: 'mock' | 'recorded', rate = 1, events = recording.events) {
  const source = createRecordingSource({ kind, recording: { ...recording, events }, info, rate })
  const received: SseEnvelope[] = []
  const statuses: ConnectionStatus[] = []
  const disconnect = source.connect({
    onEvents: (batch) => received.push(...batch),
    onStatus: (status) => statuses.push(status),
  })
  return { source, received, statuses, disconnect, state: () => applyEnvelopes(initialConsoleState(), received) }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('gate helpers', () => {
  it('skips a guarantee that is not certifiable', () => {
    expect(gateValue(0.5, 0.2, { tau0: 0.25, tau1: null })).toBe(2)
    expect(gateValue(0.1, 0.2, { tau0: 0.25, tau1: 0.1 })).toBe(2)
  })
  it('reads the thresholds of an alpha option', () => {
    const t = thresholdsAt(info.alphaOptions, 0.05)
    expect(t.tau0).toBeCloseTo(0.07847)
  })
})

describe('recording source', () => {
  it('plays the whole recording in time and ends stopped', () => {
    const { received, statuses, state } = start('mock')
    expect(statuses).toEqual(['open'])
    const first = received.length
    expect(first).toBeGreaterThan(0)
    vi.advanceTimersByTime(lastAt / 2)
    expect(received.length).toBeGreaterThan(first)
    vi.advanceTimersByTime(lastAt)
    const final = state()
    expect(final.run?.status).toBe('stopped')
    expect(final.decided).toBeGreaterThan(100)
    // Ids are the player's own and strictly increase.
    expect(received.every((e, i) => i === 0 || e.id > (received[i - 1] as SseEnvelope).id)).toBe(true)
  })

  it('pauses and resumes', async () => {
    const { source, received, state } = start('mock')
    vi.advanceTimersByTime(2000)
    await source.pause()
    const count = received.length
    vi.advanceTimersByTime(lastAt)
    expect(received.length).toBe(count)
    expect(state().run?.status).toBe('paused')
    await source.play()
    vi.advanceTimersByTime(lastAt * 2)
    expect(state().run?.status).toBe('stopped')
  })

  it('compresses time with speed and rate', async () => {
    const { source, state } = start('mock', 10)
    await source.setSpeed(600)
    vi.advanceTimersByTime(lastAt / 20 + 100)
    expect(state().run?.status).toBe('stopped')
    expect(state().run?.speed).toBe(600)
  })

  it('answers the dial like the server, with a fresh snapshot', async () => {
    const { source, state } = start('mock')
    vi.advanceTimersByTime(20_000)
    const before = state()
    await source.setAlpha(0.02)
    const after = state()
    expect(after.alpha).toBe(0.02)
    expect(after.snapshots).toBe(before.snapshots + 1)
    expect(after.cards.length).toBeGreaterThanOrEqual(before.cards.length)
    expect(after.guarantee?.alpha).toBe(0.02)
    // Later decisions are gated at the new alpha.
    vi.advanceTimersByTime(5000)
    const t = thresholdsAt(info.alphaOptions, 0.02)
    for (const card of state().cards.filter((c) => !c.promoted && c.action === null)) {
      expect(card.g).toBeCloseTo(gateValue(card.s0, card.s1, t), 4)
    }
  })

  it('keeps a message with a word of distress in the queue at every α', async () => {
    const { source, state } = start('mock')
    vi.advanceTimersByTime(lastAt * 0.7)
    const word = () => state().cards.filter((c) => c.distress_word !== undefined).map((c) => c.id).sort()
    const before = word()
    expect(before.length).toBeGreaterThan(0)
    await source.setAlpha(0.1)
    expect(word()).toEqual(before)
    expect(state().cards.some((c) => c.distress_word !== undefined && !c.passed)).toBe(true)
  })

  it('applies actions and the LLM switch in the mock', async () => {
    const { source, state } = start('mock')
    vi.advanceTimersByTime(5000)
    const card = state().cards.find((c) => c.action === null)!
    await source.applyAction(card.id, { action: 'assign', role: 'medical' })
    expect(state().cards.find((c) => c.id === card.id)?.action?.role).toBe('medical')
    await source.setLlm('simulated_down')
    expect(state().llm?.breaker).toBe('open')
    vi.advanceTimersByTime(lastAt)
    const statuses = state().cards.map((c) => c.extraction?.status)
    expect(statuses).toContain('breaker')
  })

  it('answers a draft like the server: an approval assigns what it cites', async () => {
    const { source, state } = start('mock')
    vi.advanceTimersByTime(24_000)
    const draft = state().drafts.find((d) => d.status === 'ready')!
    const cited = draft.reports.filter((r) => r.quote !== null).map((r) => r.message_id)
    expect(cited).toHaveLength(2)
    // Somebody has sent another team to the first one: it keeps that team.
    await source.applyAction(cited[0]!, { action: 'assign', role: 'logistics' })
    await source.decideDraft(draft.id, { decision: 'approve', role: 'medical' })
    const roles = cited.map((id) => state().cards.find((c) => c.id === id)?.action?.role)
    expect(roles).toEqual(['logistics', 'medical'])
    const approved = state().drafts.find((d) => d.id === draft.id)!
    expect(approved).toMatchObject({ status: 'approved', team: 'medical' })
    expect(approved.decided_at).not.toBeNull()
    expect(approved.steps.at(-1)).toMatchObject({ kind: 'approved', text: 'Approved: 1 report assigned to the medical team.' })
    const incident = state().incidents.find((i) => i.id === draft.incident_id)
    expect(incident?.open_urgent).toBe(0)
    await expect(source.decideDraft(draft.id, { decision: 'dismiss' })).rejects.toThrow('decided already')
  })

  it('labels a recorded run as fallback, and leaves the line and the model as they were recorded', async () => {
    const { source, state } = start('recorded')
    vi.advanceTimersByTime(lastAt)
    expect(state().cards.length).toBeGreaterThan(0)
    expect(state().cards.every((c) => c.origin === 'fallback')).toBe(true)
    expect(state().drafts.every((d) => d.origin === null || d.origin === 'fallback')).toBe(true)
    await expect(source.setAlpha(0.1)).rejects.toThrow('recorded run')
    await expect(source.setLlm('simulated_down')).rejects.toThrow('recorded run')
  })

  it('takes decisions in a recorded run, and the recording does not undo them', async () => {
    const { source, state } = start('recorded')
    vi.advanceTimersByTime(24_000)
    const draft = state().drafts.find((d) => d.status === 'ready')!
    await source.decideDraft(draft.id, { decision: 'approve', role: 'medical' })
    expect(state().drafts.find((d) => d.id === draft.id)).toMatchObject({ status: 'approved', team: 'medical' })
    vi.advanceTimersByTime(lastAt)
    // More came in from there later on, and the recording counts its two urgent reports as open.
    const last = recording.events.findLast((e) => e.event === 'incident.upserted' && e.data.id === draft.incident_id)
    expect(last?.data).toMatchObject({ open_urgent: 2 })
    expect(state().incidents.find((i) => i.id === draft.incident_id)?.open_urgent).toBe(0)
  })

  it('keeps the record of the agents: people correct three drafts in a row, and they are off duty', async () => {
    const written = recording.events.find((e) => e.event === 'draft.updated' && e.data.status === 'ready')!
    if (written.event !== 'draft.updated') throw new Error('no draft')
    const { team } = written.data
    const others = { rules: { author: 'rules' }, contested: { objection: 'Two jobs.' }, a: {}, b: {}, c: {}, d: {} } as const
    const copies = Object.entries(others).map(([id, other]) => ({ ...written, data: { ...written.data, ...other, id } }))
    const { source, state } = start('recorded', 1, [...recording.events.slice(0, 1), ...copies])
    vi.advanceTimersByTime(lastAt)
    const agents = () => state().run?.agents
    expect(agents()).toEqual({ on_duty: true, decided: 0, corrected: 0 })
    // Neither a draft by rules nor one that the agents asked about is on their record.
    await source.decideDraft('rules', { decision: 'dismiss' })
    await source.decideDraft('contested', { decision: 'dismiss' })
    expect(agents()).toEqual({ on_duty: true, decided: 0, corrected: 0 })
    await source.decideDraft('a', { decision: 'dismiss' })
    await source.decideDraft('b', { decision: 'approve', role: team === 'medical' ? 'sar' : 'medical' })
    expect(agents()).toEqual({ on_duty: true, decided: 2, corrected: 2 })
    await source.decideDraft('c', { decision: 'dismiss' })
    expect(agents()).toEqual({ on_duty: false, decided: 3, corrected: 3 })
    await source.recallAgents()
    expect(agents()).toEqual({ on_duty: true, decided: 0, corrected: 0 })
    await source.decideDraft('d', { decision: 'approve', role: team! })
    expect(agents()).toEqual({ on_duty: true, decided: 1, corrected: 0 })
  })

  it('takes the agents off duty at the counts that prove more than one correction in four', () => {
    const p = 0.25
    const choose = (n: number, k: number): number => (k === 0 ? 1 : (choose(n - 1, k - 1) * n) / k)
    const chance = (n: number, k: number) => choose(n, k) * p ** k * (1 - p) ** (n - k)
    // The mixture martingale of the server's bound: 1 / 0.05 = 20 is proof with 95% confidence.
    const evidence = (n: number, k: number) => {
      const atMost = Array.from({ length: k + 1 }, (_, i) => chance(n + 1, i)).reduce((a, b) => a + b, 0)
      return atMost / ((n + 1) * chance(n, k) * (1 - p))
    }
    expect(FEWEST_CORRECTIONS).toHaveLength(21)
    FEWEST_CORRECTIONS.forEach((fewest, n) => {
      if (n < 3) return expect([fewest, evidence(n, n) < 20]).toEqual([Infinity, true])
      expect(evidence(n, fewest)).toBeGreaterThanOrEqual(20)
      expect(evidence(n, fewest - 1)).toBeLessThan(20)
    })
  })

  it('calls the same cards urgent as the run that was recorded', () => {
    const urgent = (kind: 'mock' | 'recorded') => {
      const { state } = start(kind)
      vi.advanceTimersByTime(lastAt)
      return state().cards.filter(isLikelyUrgent).map((c) => c.id)
    }
    expect(urgent('recorded')).toEqual(urgent('mock'))
  })

  it('jumps ahead in a recorded run, and never back', () => {
    const { source, state } = start('recorded')
    vi.advanceTimersByTime(1000)
    const { first } = source.tour!
    expect(state().drafts).toEqual([])
    source.skipTo!(first.at)
    expect(state().drafts.find((d) => d.id === first.id)?.status).toBe('ready')
    const decided = state().decided
    source.skipTo!(1000)
    expect(state().decided).toBe(decided)
    // It goes on from there.
    vi.advanceTimersByTime(lastAt - first.at + 100)
    expect(state().run?.status).toBe('stopped')
  })

  it('stays paused when it jumps ahead', async () => {
    // A server tells every second that the run plays.
    const beat = { ...recording.events.find((e) => e.event === 'run.state')!, at_ms: 5000 }
    const { source, state } = start('recorded', 1, [...recording.events, beat].sort((a, b) => a.at_ms! - b.at_ms!))
    await source.pause()
    source.skipTo!(source.tour!.first.at)
    expect(state().run?.status).toBe('paused')
    const { decided } = state()
    vi.advanceTimersByTime(5000)
    expect(state().decided).toBe(decided)
  })

  it('names the drafts of the tour: the first one of the model, and the first one that came back', () => {
    const drafts = recording.events.flatMap((e) => (e.event === 'draft.updated' ? [{ at: e.at_ms!, ...e.data }] : []))
    const ready = drafts.filter((d) => d.status === 'ready' && d.author === 'agent')
    expect(start('recorded').source.tour).toEqual({
      first: { id: ready[0]!.id, at: ready[0]!.at },
      returned: { id: ready[0]!.id, at: ready[0]!.at, reason: 'Sent back: The number 2 is in no cited report.' },
      reviewed: true,
      objected: ready.filter((d) => d.steps.some((s) => s.kind === 'objected')).length,
    })
    const tourOf = (events: typeof recording.events, kind: 'mock' | 'recorded' = 'recorded') =>
      createRecordingSource({ kind, recording: { ...recording, events }, info }).tour
    // Without the one that was sent back, the second stop falls away.
    const smooth = recording.events.filter((e) => e.event !== 'draft.updated' || e.data.id !== ready[0]!.id)
    expect(tourOf(smooth)).toMatchObject({ first: { id: ready[1]!.id, at: ready[1]!.at }, returned: null })
    // The console asks whether one team can serve both places of this one: another is the better first example.
    const quotes = ['A boat to Pine Rd, please', 'Cochin University is now a shelter']
    const apart = recording.events.map((e) =>
      e.event === 'draft.updated' && e.data.id === ready[0]!.id
        ? {
            ...e,
            data: {
              ...e.data,
              summary: 'Send a boat to Pine Rd and food to Cochin University.',
              reports: e.data.reports.map((r, i) => ({ ...r, quote: quotes[i] ?? null })),
            },
          }
        : e,
    )
    expect(tourOf(apart)?.first.id).toBe(ready[1]!.id)
    const alone = apart.filter((e) => e.event !== 'draft.updated' || e.data.id === ready[0]!.id)
    expect(tourOf(alone)?.first.id).toBe(ready[0]!.id)
    // The tour says "one job for one team", so a draft that also asks for another team's work comes later.
    const mixed = recording.events.map((e) =>
      e.event === 'draft.updated' && e.data.id === ready[0]!.id
        ? { ...e, data: { ...e.data, needs: ['rescue' as const, 'food' as const] } }
        : e,
    )
    expect(tourOf(mixed)?.first.id).toBe(ready[1]!.id)
    expect(tourOf(recording.events.filter((e) => e.event !== 'draft.updated'))).toBeUndefined()
    expect(tourOf(recording.events, 'mock')).toBeUndefined()
  })

  it('measures a recorded run against the recording, which may hold only the start of its event', async () => {
    const events = recording.events.map((e) =>
      e.event === 'run.state' ? { ...e, data: { ...e.data, progress: e.data.progress / 20 } } : e,
    )
    const source = createRecordingSource({ kind: 'recorded', recording: { ...recording, events }, info })
    const received: SseEnvelope[] = []
    source.connect({ onEvents: (batch) => received.push(...batch), onStatus: () => undefined })
    const run = () => applyEnvelopes(initialConsoleState(), received).run
    vi.advanceTimersByTime(lastAt / 2)
    await source.pause()
    expect(run()?.progress).toBeCloseTo(0.5)
    await source.play()
    vi.advanceTimersByTime(lastAt)
    expect(run()?.status).toBe('stopped')
    expect(run()?.progress).toBeCloseTo(1)
  })

  it('stops delivering after disconnect', () => {
    const { received, disconnect, statuses } = start('mock')
    disconnect()
    const count = received.length
    vi.advanceTimersByTime(lastAt)
    expect(received.length).toBe(count)
    expect(statuses.at(-1)).toBe('closed')
  })
})
