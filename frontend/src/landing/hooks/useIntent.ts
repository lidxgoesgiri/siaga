import { createContext, useCallback, useEffect, useState } from 'react'

/** Whether the visitor uses the page, for a component that has to know without its parents drawing again. */
export const InUseContext = createContext(true)

/**
 * `ready` is true once the visitor shows intent to use the page: a scroll, wheel, touch or key
 * press, or a link to an anchor further down; with `pointer`, a pointer move or press as well.
 * A page that is only opened never turns it on. `trigger` turns it on from code.
 */
export function useIntent({ pointer = false }: { pointer?: boolean } = {}): { ready: boolean; trigger: () => void } {
  const [ready, setReady] = useState(() => typeof window !== 'undefined' && window.location.hash.length > 1)
  const trigger = useCallback(() => setReady(true), [])
  // Read here and not in the effect, where it would lay out everything that was just added.
  const [startY] = useState(() => window.scrollY)

  useEffect(() => {
    if (ready) return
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
  }, [ready, pointer, startY, trigger])

  return { ready, trigger }
}
