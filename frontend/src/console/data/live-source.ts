/*
  The live run: GET /v1/runs/{id}/stream through EventSource, controls through the REST API.
  EventSource reconnects on its own and sends Last-Event-ID, so the server replays what was
  missed (or a fresh queue.snapshot after more than 1,000 events).
*/
import { SSE_EVENT_NAMES, type Run, type SseEnvelope } from '@/contract'
import { api } from './api'
import { newIdempotencyKey, type RunSource, type RunSourceListener } from './source'

export function createLiveSource(run: Run): RunSource {
  const runId = run.id
  return {
    kind: 'live',
    info: {
      runId,
      eventId: run.event,
      eventName: run.event_name,
      alphaOptions: run.alpha_options,
      speed: run.speed,
    },
    actionsDisabledReason: null,
    tryMessageDisabledReason: null,
    connect(listener: RunSourceListener) {
      let closed = false
      let source: EventSource | null = null
      let retryTimer: ReturnType<typeof setTimeout> | undefined

      let first = true
      const open = () => {
        listener.onStatus('connecting')
        if (!first) listener.onResync?.()
        first = false
        source = new EventSource(api.streamUrl(runId))
        source.onopen = () => listener.onStatus('open')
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
            listener.onEvents([envelope])
          })
        }
      }
      open()
      // A reload or a closed tab would otherwise leave the run playing for up to an hour, holding
      // one of the client's two run slots and one of the five shared ones.
      const stopOnLeave = () => api.stopOnLeave(runId)
      window.addEventListener('pagehide', stopOnLeave)

      return () => {
        closed = true
        window.removeEventListener('pagehide', stopOnLeave)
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
    setLlm: async (mode) => {
      await api.setLlm(runId, mode)
    },
    applyAction: async (messageId, action) => {
      await api.applyAction(messageId, action, newIdempotencyKey())
    },
    tryMessage: async (text) => {
      await api.tryMessage(runId, text)
    },
    searchSummary: async (query) => (await api.searchSummary(runId, query)).items,
    fetchReceipt: async (messageId) => (await api.message(messageId)).receipt,
  }
}
