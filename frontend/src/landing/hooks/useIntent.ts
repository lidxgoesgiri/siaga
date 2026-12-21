import { useCallback, useEffect, useState } from 'react'

/**
 * `ready` is true once the visitor shows intent to use the page: a scroll, wheel, touch or key
 * press, or a link to an anchor further down; with `pointer`, a pointer move or press as well.
 * With `idleMs` it also turns on by itself, once the page has been open that long and the browser
 * has nothing else to do. `trigger` turns it on from code.
 */
export function useIntent({ pointer = false, idleMs }: { pointer?: boolean; idleMs?: number } = {}): {
  ready: boolean
  trigger: () => void
} {
  const [ready, setReady] = useState(() => typeof window !== 'undefined' && window.location.hash.length > 1)
  const trigger = useCallback(() => setReady(true), [])

  useEffect(() => {
    if (ready) return
    const startY = window.scrollY
    const onScroll = () => {
      if (Math.abs(window.scrollY - startY) > 4) trigger()
    }
    const listeners: [string, () => void][] = [
      ['scroll', onScroll],
      ['wheel', trigger],
      ['touchmove', trigger],
      ['keydown', trigger],
      ['hashchange', trigger],
    ]
    if (pointer) listeners.push(['pointermove', trigger], ['pointerdown', trigger])
    for (const [type, listener] of listeners) window.addEventListener(type, listener, { passive: true })
    return () => {
      for (const [type, listener] of listeners) window.removeEventListener(type, listener)
    }
  }, [ready, pointer, trigger])

  useEffect(() => {
    if (ready || idleMs === undefined) return
    let idle = 0
    const timer = window.setTimeout(() => {
      // Safari has no requestIdleCallback.
      if (window.requestIdleCallback) idle = window.requestIdleCallback(trigger, { timeout: 1000 })
      else trigger()
    }, idleMs)
    return () => {
      window.clearTimeout(timer)
      if (idle > 0) window.cancelIdleCallback(idle)
    }
  }, [ready, idleMs, trigger])

  return { ready, trigger }
}
