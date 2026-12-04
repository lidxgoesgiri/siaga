import { useEffect, useState } from 'react'
import { apiUrl } from '@/shared/api/config'

type Status = 'checking' | 'online' | 'waking' | 'unreachable'

const TIMEOUT_MS = 5_000
const RETRY_MS = 8_000
/** About two minutes of retries, enough for a Render free instance to wake up. */
const MAX_TRIES = 16

const TEXT: Record<Status, string> = {
  checking: 'Checking the live demo',
  online: 'Live demo: online',
  waking: 'Waking the demo server (about 1 min)',
  unreachable: 'Demo server not answering. The replay data on this page is static.',
}

/**
 * Calls /healthz once on load, which also wakes the API on Render's free tier, and retries while
 * it is waking. The pill text is a live region, so screen readers hear when the demo is ready.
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
      try {
        const response = await fetch(apiUrl('/healthz'), { signal: controller.signal, cache: 'no-store' })
        ok = response.ok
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
        setStatus('unreachable')
        return
      }
      setStatus('waking')
      timer = window.setTimeout(check, RETRY_MS)
    }
    void check()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [])

  return (
    <p
      role="status"
      className="inline-flex min-h-8 items-center gap-2 rounded-full border border-border bg-surface px-3 py-1 text-sm text-ink-dim"
    >
      <span
        aria-hidden="true"
        className={
          status === 'online'
            ? 'size-2 rounded-full bg-verify'
            : status === 'unreachable'
              ? 'size-2 rounded-full border border-ink-dim'
              : 'size-2 rounded-full bg-ink-dim'
        }
      />
      <span className={status === 'online' ? 'text-verify' : undefined}>{TEXT[status]}</span>
    </p>
  )
}
