import { useEffect, useState } from 'react'

/**
 * True once the visitor shows intent to use the page: a scroll, wheel, touch or key press, or a
 * link to an anchor further down; with `pointer`, a pointer move or press as well. A page that is
 * only opened (a link preview, a lab test) never turns it on.
 */
export function useIntent({ pointer = false }: { pointer?: boolean } = {}): boolean {
  const [intent, setIntent] = useState(() => typeof window !== 'undefined' && window.location.hash.length > 1)

  useEffect(() => {
    if (intent) return
    const startY = window.scrollY
    const on = () => setIntent(true)
    const onScroll = () => {
      if (Math.abs(window.scrollY - startY) > 4) on()
    }
    const listeners: [string, () => void][] = [
      ['scroll', onScroll],
      ['wheel', on],
      ['touchmove', on],
      ['keydown', on],
      ['hashchange', on],
    ]
    if (pointer) listeners.push(['pointermove', on], ['pointerdown', on])
    for (const [type, listener] of listeners) window.addEventListener(type, listener, { passive: true })
    return () => {
      for (const [type, listener] of listeners) window.removeEventListener(type, listener)
    }
  }, [intent, pointer])

  return intent
}
