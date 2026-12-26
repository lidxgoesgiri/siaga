import { useEffect, useRef, useState } from 'react'
import { useLatest } from '@/shared/hooks/use-latest'
import { plural } from '../format'

/** How often news is announced, batched, so a burst is one message. */
export const ANNOUNCE_EVERY_MS = 3_000

/** A polite live region that says how many urgent cards and drafts came since the last announcement. */
export function LiveAnnouncer({ arrivals, drafts }: { arrivals: number; drafts: number }) {
  const [message, setMessage] = useState('')
  const announced = useRef({ arrivals, drafts })
  const latest = useLatest({ arrivals, drafts })

  useEffect(() => {
    const timer = setInterval(() => {
      const cards = latest.current.arrivals - announced.current.arrivals
      const written = latest.current.drafts - announced.current.drafts
      if (cards <= 0 && written <= 0) return
      announced.current = latest.current
      setMessage(
        [
          cards > 0 && `${plural(cards, 'new urgent message')} in the queue.`,
          written > 0 && `${plural(written, 'new draft')} to decide.`,
        ]
          .filter(Boolean)
          .join(' '),
      )
    }, ANNOUNCE_EVERY_MS)
    return () => clearInterval(timer)
  }, [latest])

  return (
    <div aria-live="polite" aria-atomic="true" className="sr-only" data-testid="live-announcer">
      {message}
    </div>
  )
}
