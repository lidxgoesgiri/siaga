import { useEffect, useRef, useState } from 'react'

/**
 * The value, updated at most once per interval. The latest value always lands at the end of an
 * interval, so the display never stays stale.
 */
export function useThrottledValue<T>(value: T, intervalMs: number): T {
  const [shown, setShown] = useState(value)
  const lastAt = useRef(0)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => {
    const now = Date.now()
    const wait = lastAt.current + intervalMs - now
    clearTimeout(timer.current)
    if (wait <= 0) {
      lastAt.current = now
      setShown(value)
      return
    }
    timer.current = setTimeout(() => {
      lastAt.current = Date.now()
      setShown(value)
    }, wait)
    return () => clearTimeout(timer.current)
  }, [value, intervalMs])

  return shown
}
