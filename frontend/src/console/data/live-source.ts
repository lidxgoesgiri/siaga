/*
  The live run: GET /v1/runs/{id}/stream through EventSource, controls through the REST API.
  EventSource reconnects on its own and sends Last-Event-ID, so the server replays what was
  missed (or a fresh queue.snapshot after more than 1,000 events). A snapshot carries no
  incidents and no drafts, so every time the stream opens both are loaded from their lists too.
*/
import { SSE_EVENT_NAMES, type Run, type SseEnvelope } from '@/contract'
import { api } from './api'
import { newIdempotencyKey, type OwnMessages, type RunSource, type RunSourceListener } from './source'

/** `list` is set for a run of the visitor's own messages. */
export function createLiveSource(run: Run, list?: Pick<OwnMessages, 'imported' | 'list' | 'country'>): RunSource {
  const runId = run.id
  return {
    kind: 'live',
    own: list && {
      ...list,
      add: async (messages) => (await api.importMessages(runId, messages)).accepted,
      below: () => api.below(runId),
    },
    info: {
      runId,
      eventId: run.event,
      eventName: run.event_name,
      alphaOptions: run.alpha_options,
      speed: run.speed,
      autoGuardrail: run.auto_guardrail,
      reportKey: run.report_key,
    },
    actionsDisabledReason: null,
    tryMessageDisabledReason: null,
    connect(listener: RunSourceListener) {
      let closed = false
      let source: EventSource | null = null
      let retryTimer: ReturnType<typeof setTimeout> | undefined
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
          if (source.readyState === EventSource.CLOSED) {
            // The browser gave up (for example a 5xx). Try again with a new connection.
            listener.onStatus('reconnecting')
            retryTimer = setTimeout(open, 3_000)
          } else {
            listener.onStatus('reconnecting')
          }
        }
        for (const name of SSE_EVENT_NAMES) {
          source.addEventListener(name, (message: MessageEvent<string>) => {
            const id = Number(message.lastEventId)
            const envelope = { id, event: name, data: JSON.parse(message.data) } as SseEnvelope
            if (envelope.event === 'incident.upserted' || envelope.event === 'draft.updated') {
              streamed.add(envelope.data.id)
            }
            listener.onEvents([envelope])
          })
        }
      }
      open()
      // A reload or a closed tab would otherwise leave the run holding one of the client's two run
      // slots and one of the five shared ones until the server stops it, some minutes later. A page
      // kept in the back/forward cache (a quick app switch on a phone) may come back, so its run
      // plays on until then.
      const stopOnLeave = (event: PageTransitionEvent) => {
        if (!event.persisted) api.stopOnLeave(runId)
      }
      // A page restored from that cache can find its stream closed by the browser: open a new one.
      const reopenOnShow = (event: PageTransitionEvent) => {
        if (event.persisted && source?.readyState === EventSource.CLOSED) open()
      }
      window.addEventListener('pagehide', stopOnLeave)
      window.addEventListener('pageshow', reopenOnShow)

      return () => {
        closed = true
        window.removeEventListener('pagehide', stopOnLeave)
        window.removeEventListener('pageshow', reopenOnShow)
        clearTimeout(retryTimer)
        source?.close()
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
  }
}
