/*
  How the console gets to a running replay, including the failure states of the UI spec:
  waking the API (/healthz every 5 s for up to 90 s), all five run slots busy (429 with
  Retry-After), an API that stays unreachable or answers 503, and the recorded run as the fallback.
*/
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import type { EventSummary } from '@/contract'
import { ApiRequestError, api } from '../data/api'
import { createLiveSource } from '../data/live-source'
import { loadRecordedSource } from '../data/recorded'
import { OWN_MESSAGES, type OwnMessages, type RunSource } from '../data/source'
import type { MarkedList } from '../own/messages'

/** True in development and in the e2e build; false in production, so the fixtures stay out. */
export const MOCK_AVAILABLE = import.meta.env.DEV || import.meta.env.MODE === 'e2e'

export const WAKE_POLL_MS = 5_000
export const WAKE_LIMIT_MS = 90_000

export type SessionMode = 'live' | 'mock'

export type Phase =
  | { kind: 'checking' }
  | { kind: 'waking'; startedAt: number }
  /** No live replay: the API answered 503 (unavailable), or never answered (status null). */
  | { kind: 'unreachable'; status: 503 | null }
  | { kind: 'setup'; mode: SessionMode; events: EventSummary[] }
  | { kind: 'starting'; mode: SessionMode; events: EventSummary[] }
  | { kind: 'busy'; retryAt: number; events: EventSummary[] }
  | { kind: 'failed'; message: string; events: EventSummary[] }
  | { kind: 'loading-recorded' }
  | { kind: 'no-recording'; message: string }
  | { kind: 'running'; source: RunSource }

/** A list of the visitor's own messages, and how to sort it. */
export interface OwnList extends MarkedList {
  /** Where towns are looked up; null for no map. */
  country: string | null
  /** Lets a language model read the messages. */
  llm: boolean
}

export interface SessionOptions {
  /** ?source=mock (development and e2e builds) or ?source=recorded. */
  requested: 'live' | 'mock' | 'recorded'
  /** ?rate= time compression for the mock run (tests). */
  rate?: number
}

const withTimeout = async <T,>(task: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), ms)
  try {
    return await task(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

/** A 503 means the API is up but turned away (for example a suspended host): waiting does not help. */
const unavailable = (error: unknown) => error instanceof ApiRequestError && error.status === 503

export function useConsoleSession({ requested, rate }: SessionOptions) {
  const [, setParams] = useSearchParams()
  const [phase, setPhase] = useState<Phase>({ kind: 'checking' })
  const alive = useRef(true)
  const generation = useRef(0)

  const safeSet = useCallback((gen: number, next: Phase) => {
    if (alive.current && gen === generation.current) setPhase(next)
  }, [])

  const loadMockSetup = useCallback(
    async (gen: number) => {
      if (!MOCK_AVAILABLE) return
      const { mockEvents } = await import('../data/mock')
      safeSet(gen, { kind: 'setup', mode: 'mock', events: mockEvents })
    },
    [safeSet],
  )

  const watchRecorded = useCallback(async () => {
    const gen = ++generation.current
    safeSet(gen, { kind: 'loading-recorded' })
    try {
      const source = await loadRecordedSource()
      safeSet(gen, { kind: 'running', source })
    } catch (error) {
      safeSet(gen, { kind: 'no-recording', message: error instanceof Error ? error.message : 'No recorded run.' })
    }
  }, [safeSet])

  const connectLive = useCallback(async () => {
    const gen = ++generation.current
    safeSet(gen, { kind: 'checking' })
    const startedAt = Date.now()
    for (;;) {
      try {
        await withTimeout((signal) => api.health(signal), 4_000)
        break
      } catch (error) {
        if (gen !== generation.current) return
        if (unavailable(error)) return void safeSet(gen, { kind: 'unreachable', status: 503 })
        if (Date.now() - startedAt >= WAKE_LIMIT_MS) {
          safeSet(gen, { kind: 'unreachable', status: null })
          return
        }
        safeSet(gen, { kind: 'waking', startedAt })
        await new Promise((resolve) => setTimeout(resolve, WAKE_POLL_MS))
        if (gen !== generation.current) return
      }
    }
    try {
      const { events } = await api.events()
      safeSet(gen, { kind: 'setup', mode: 'live', events })
    } catch (error) {
      if (unavailable(error)) return void safeSet(gen, { kind: 'unreachable', status: 503 })
      safeSet(gen, { kind: 'failed', message: error instanceof Error ? error.message : 'Could not load the events.', events: [] })
    }
  }, [safeSet])

  const begin = useCallback(() => {
    if (requested === 'recorded') return void watchRecorded()
    if (requested === 'mock' && MOCK_AVAILABLE) return void loadMockSetup(++generation.current)
    return void connectLive()
  }, [requested, watchRecorded, loadMockSetup, connectLive])

  useEffect(() => {
    alive.current = true
    begin()
    return () => {
      alive.current = false
      generation.current += 1
    }
  }, [begin])

  /** Leaves the start screen for the run that `open` brings, or says why there is none. */
  const launch = useCallback(
    async (open: (mode: SessionMode) => Promise<RunSource>) => {
      if (phase.kind !== 'setup' && phase.kind !== 'busy' && phase.kind !== 'failed') return
      const events = phase.events
      const mode: SessionMode = phase.kind === 'setup' ? phase.mode : 'live'
      const gen = ++generation.current
      safeSet(gen, { kind: 'starting', mode, events })
      try {
        safeSet(gen, { kind: 'running', source: await open(mode) })
      } catch (error) {
        if (error instanceof ApiRequestError && error.status === 429) {
          const seconds = error.retryAfterS ?? 30
          safeSet(gen, { kind: 'busy', retryAt: Date.now() + seconds * 1000, events })
          return
        }
        if (unavailable(error)) return void safeSet(gen, { kind: 'unreachable', status: 503 })
        safeSet(gen, {
          kind: 'failed',
          message: error instanceof Error ? error.message : 'The run could not start.',
          events,
        })
      }
    },
    [phase, safeSet],
  )

  const start = useCallback(
    (eventId: string, speed: number) =>
      launch(async (mode) => {
        if (mode === 'mock' && MOCK_AVAILABLE) {
          const { createMockSource } = await import('../data/mock')
          return createMockSource({ speed, rate })
        }
        return createLiveSource(await api.createRun({ event: eventId, speed }))
      }),
    [launch, rate],
  )

  const startOwn = useCallback(
    ({ messages, urgent, country, llm }: OwnList) =>
      launch(async () => {
        const run = await api.createRun({ event: OWN_MESSAGES, ...(country && { country }) })
        try {
          // The server starts such a run with the model off.
          if (llm) await api.setLlm(run.id, 'on')
          const { accepted, ids } = await api.importMessages(run.id, messages)
          // The answer names a text that stands in the list twice by one id.
          const list = new Map<string, OwnMessages['list'][number]>()
          messages.forEach((text, i) => {
            const id = ids[i] as string
            list.set(id, { id, text, urgent: urgent.has(text) })
          })
          return createLiveSource(run, { imported: accepted, country, list: [...list.values()] })
        } catch (error) {
          // An empty run would hold one of the shared slots.
          api.stopOnLeave(run.id)
          throw error
        }
      }),
    [launch],
  )

  /**
   * Starts over: checks the live server and offers its events. An address that asks for the
   * recorded run would only play it again, so that part goes first.
   */
  const reset = useCallback(() => {
    if (requested !== 'recorded') return begin()
    setParams(
      (params) => {
        params.delete('source')
        return params
      },
      { replace: true },
    )
  }, [requested, begin, setParams])

  return { phase, start, startOwn, watchRecorded, reset }
}
