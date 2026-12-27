/*
  The live run: GET /v1/runs/{id}/stream through EventSource, controls through the REST API.
  EventSource reconnects on its own and sends Last-Event-ID, so the server replays what was
  missed (or a fresh queue.snapshot after more than 1,000 events). A snapshot carries no
  incidents and no drafts, so every time the stream opens both are loaded from their lists too.
*/
import { SSE_EVENT_NAMES, type Run, type SseEnvelope } from '@/contract'
import { api } from './api'
import { OWN_MESSAGES, newIdempotencyKey, type OwnMessages, type RunSource, type RunSourceListener } from './source'

/** `list` is what this page sent to a run of own messages; one opened by its id alone has none. */
export function createLiveSource(
  run: Run,
  list: Pick<OwnMessages, 'imported' | 'list'> = { imported: 0, list: [] },
): RunSource {
  const runId = run.id
  return {
    kind: 'live',
    own:
      run.event === OWN_MESSAGES
        ? {
            ...list,
            country: run.country ?? null,
            add: async (messages) => (await api.importMessages(runId, messages)).accepted,
            below: () => api.below(runId),
          }
        : undefined,
    info: {
      runId,
      eventId: run.event,
      eventName: run.event_name,
      alphaOptions: run.alpha_options,
      speed: run.speed,
      autoGuardrail: run.auto_guardrail,
      reportKey: run.report_key,
      teamKeys: run.team_keys,
    },
    tryMessageDisabledReason: null,
    connect(listener: RunSourceListener) {
      let closed = false
      let source: EventSource | null = null
      let retryTimer: ReturnType<typeof setTimeout> | undefined
      let stopped = run.status === 'stopped'
      /** Incidents and drafts the stream sent since it opened: its copy is newer than a list's. */
      let streamed = new Set<string>()

      const loadLists = () => {
        const seen = new Set<string>()
        streamed = seen
        const load = <T extends { id: string }>(list: Promise<T[]>, deliver?: (items: T[]) => void) =>
          list.then(
            (items) => {
              if (!closed && streamed === seen) deliver?.(items.filter(({ id }) => !seen.has(id)))
            },
            // The stream still brings every one that changes from now on.
            () => undefined,
          )
        void load(api.incidents(runId).then((list) => list.incidents), listener.onIncidents)
        void load(api.drafts(runId).then((list) => list.drafts), listener.onDrafts)
      }

      let first = true
      const open = () => {
        clearTimeout(retryTimer)
        source?.close()
        listener.onStatus('connecting')
        if (!first) listener.onResync?.()
        first = false
        source = new EventSource(api.streamUrl(runId))
        source.onopen = () => {
          listener.onStatus('open')
          loadLists()
        }
        source.onerror = () => {
          if (closed || source === null) return
          const refused = source.readyState === EventSource.CLOSED
          // The server ends the stream of a run that has stopped, and turns the browser away when it
          // comes back for more. Nothing is missing then.
          if (stopped) return void (refused && listener.onStatus('closed'))
          listener.onStatus('reconnecting')
          // The browser gave up (for example a 5xx). Try again with a new connection.
          if (refused) retryTimer = setTimeout(open, 3_000)
        }
        for (const name of SSE_EVENT_NAMES) {
          source.addEventListener(name, (message: MessageEvent<string>) => {
            const id = Number(message.lastEventId)
            const envelope = { id, event: name, data: JSON.parse(message.data) } as SseEnvelope
            if (envelope.event === 'incident.upserted' || envelope.event === 'draft.updated') {
              streamed.add(envelope.data.id)
            }
            if (envelope.event === 'run.state') stopped = envelope.data.status === 'stopped'
            listener.onEvents([envelope])
          })
        }
      }
      open()
      // Told that a page is gone, the server stops a run that nobody else watches some seconds later:
      // time enough for a reload. Else it would hold one of the shared slots for minutes. A page kept
      // in the back/forward cache (a quick app switch on a phone) may come back, so it says nothing.
      const leave = (event?: PageTransitionEvent) => {
        if (!event?.persisted && !stopped) api.leave(runId)
      }
      // A page restored from that cache can find its stream closed by the browser: open a new one.
      const reopenOnShow = (event: PageTransitionEvent) => {
        if (event.persisted && source?.readyState === EventSource.CLOSED) open()
      }
      window.addEventListener('pagehide', leave)
      window.addEventListener('pageshow', reopenOnShow)

      return () => {
        closed = true
        window.removeEventListener('pagehide', leave)
        window.removeEventListener('pageshow', reopenOnShow)
        clearTimeout(retryTimer)
        source?.close()
        leave()
        listener.onStatus('closed')
      }
    },
    play: async () => {
      await api.resume(runId)
    },
    pause: async () => {
      await api.pause(runId)
    },
    stop: async () => {
      await api.stop(runId)
    },
    setSpeed: async (speed) => {
      await api.setSpeed(runId, speed)
    },
    setAlpha: async (alpha) => {
      await api.setAlpha(runId, alpha)
    },
    setGuardrail: async (auto) => (await api.setGuardrail(runId, auto)).auto_guardrail ?? auto,
    recallAgents: async () => {
      await api.recallAgents(runId)
    },
    setLlm: async (mode) => {
      await api.setLlm(runId, mode)
    },
    applyAction: async (messageId, action) => {
      await api.applyAction(messageId, action, newIdempotencyKey())
    },
    decideDraft: async (draftId, decision) => {
      await api.decideDraft(draftId, decision)
    },
    tryMessage: async (text) => (await api.tryMessage(runId, text)).id,
    searchSummary: (query, cursor) => api.searchSummary(runId, query, cursor),
    fetchReceipt: async (messageId) => (await api.message(messageId)).receipt,
    sealedLog: () => api.sealedLog(runId),
  }
}
