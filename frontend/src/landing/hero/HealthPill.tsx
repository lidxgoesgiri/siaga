import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { apiUrl } from '@/shared/api/config'
import { CONSOLE_HREF } from '../links'

type Status = 'checking' | 'online' | 'waking' | 'unavailable' | 'unreachable'

const TIMEOUT_MS = 5_000
const RETRY_MS = 8_000
/** About two minutes of retries, enough for a Render free instance to wake up. */
const MAX_TRIES = 16

const TEXT: Record<Status, string> = {
  checking: 'Checking the live demo…',
  online: 'Live demo: online',
  waking: 'Waking the demo server (about 1 min)',
  unavailable: 'The live server is unavailable right now.',
  unreachable: 'The live server is not answering right now.',
}

/**
 * Calls /healthz once on load, which also wakes the API on Render's free tier, and retries while
 * it is waking. The pill text is a live region, so screen readers hear when the demo is ready.
 * A 503 is not a server waking up: the pill says so at once, and offers the recorded run.
 */
export function HealthPill() {
  const [status, setStatus] = useState<Status>('checking')

  useEffect(() => {
    let cancelled = false
    let timer = 0
    let tries = 0
    const check = async () => {
      tries += 1
      const controller = new AbortController()
      const abort = window.setTimeout(() => controller.abort(), TIMEOUT_MS)
      let ok = false
      let unavailable = false
      try {
        const response = await fetch(apiUrl('/healthz'), { signal: controller.signal, cache: 'no-store' })
        ok = response.ok
        unavailable = response.status === 503
      } catch {
        ok = false
      } finally {
        window.clearTimeout(abort)
      }
      if (cancelled) return
      if (ok) {
        setStatus('online')
        return
      }
      if (tries >= MAX_TRIES) {
        setStatus(unavailable ? 'unavailable' : 'unreachable')
        return
      }
      // A 503 can clear (a deploy, a resumed host), so the checks go on behind the message.
      setStatus(unavailable ? 'unavailable' : 'waking')
      timer = window.setTimeout(check, RETRY_MS)
    }
    void check()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [])

  const down = status === 'unavailable' || status === 'unreachable'
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <p
        role="status"
        className="inline-flex min-h-8 items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-sm text-ink-dim"
      >
        <span
          aria-hidden="true"
          className={
            status === 'online'
              ? 'size-2 rounded-full bg-verify'
              : down
                ? 'size-2 rounded-full border border-ink-dim'
                : 'size-2 rounded-full border border-verify'
          }
        />
        <span className={status === 'online' ? 'text-verify' : undefined}>{TEXT[status]}</span>
      </p>
      {down && (
        <Link
          to={`${CONSOLE_HREF}?source=recorded`}
          viewTransition
          className="inline-flex h-9 items-center rounded-md border border-input bg-surface px-4 text-sm font-semibold text-ink transition-colors duration-(--dur-micro) hover:bg-surface-raised pointer-coarse:min-h-11"
        >
          Watch a recorded run
        </Link>
      )}
    </div>
  )
}
