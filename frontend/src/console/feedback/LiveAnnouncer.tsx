import { useEffect, useRef, useState } from 'react'
import { useLatest } from '@/shared/hooks/use-latest'

/** How often new urgent cards are announced, batched, so a burst is one message. */
export const ANNOUNCE_EVERY_MS = 3_000

/** A polite live region that says how many urgent cards arrived since the last announcement. */
export function LiveAnnouncer({ arrivals }: { arrivals: number }) {
  const [message, setMessage] = useState('')
  const announced = useRef(arrivals)
  const latest = useLatest(arrivals)

  useEffect(() => {
    const timer = setInterval(() => {
      const count = latest.current - announced.current
      if (count <= 0) return
      announced.current = latest.current
      setMessage(count === 1 ? '1 new urgent message in the queue.' : `${count} new urgent messages in the queue.`)
    }, ANNOUNCE_EVERY_MS)
    return () => clearInterval(timer)
  }, [latest])

  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only" data-testid="live-announcer">
      {message}
    </div>
  )
}
