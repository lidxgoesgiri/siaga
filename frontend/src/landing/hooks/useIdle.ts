import { useEffect, useState } from 'react'

/**
 * Runs `callback` after `delay` ms, once the browser has nothing else to do (a second later at the
 * latest). Returns a function that calls it off.
 */
export function whenIdle(callback: () => void, delay: number): () => void {
  let request = 0
  const timer = window.setTimeout(() => {
    // Safari has no requestIdleCallback.
    if ('requestIdleCallback' in window) request = window.requestIdleCallback(callback, { timeout: 1000 })
    else callback()
  }, delay)
  return () => {
    window.clearTimeout(timer)
    if (request > 0) window.cancelIdleCallback(request)
  }
}

/** True once the page has been open for `ms` and the browser has nothing else to do. */
export function useIdle(ms: number): boolean {
  const [idle, setIdle] = useState(false)
  useEffect(() => whenIdle(() => setIdle(true), ms), [ms])
  return idle
}
