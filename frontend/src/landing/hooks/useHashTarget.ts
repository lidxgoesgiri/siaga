import { useEffect } from 'react'
import { lenisControl } from './useLenis'

/**
 * How long after a jump the page may still grow. The result files load once the sections are up,
 * which takes seconds on a slow connection.
 */
const SETTLE_MS = 10_000

/**
 * Keeps the section named in the address in view while the page settles. A link can be followed
 * before its section exists or while the sections above it still fill in. The jump is not smooth:
 * the growth makes ScrollTrigger measure again, which stops a native smooth scroll halfway.
 */
export function useHashTarget(): void {
  useEffect(() => {
    let settledAt = 0
    let followed = ''
    const settle = () => {
      settledAt = performance.now() + SETTLE_MS
      followed = window.location.hash
    }
    const align = () => {
      // The page can grow between the click on a link and its hashchange event.
      if (window.location.hash !== followed) settle()
      if (performance.now() >= settledAt) return
      const section = document.getElementById(window.location.hash.slice(1))
      if (!section) return
      // A smooth scroll under way still aims at where the section was.
      lenisControl.current?.reset()
      section.scrollIntoView()
    }
    const letGo = () => {
      settledAt = 0
    }

    settle()
    align()
    const observer = new ResizeObserver(align)
    observer.observe(document.body)
    window.addEventListener('hashchange', settle)
    const visitorInput = ['wheel', 'touchmove', 'keydown', 'pointerdown']
    for (const type of visitorInput) window.addEventListener(type, letGo, { passive: true })
    return () => {
      observer.disconnect()
      window.removeEventListener('hashchange', settle)
      for (const type of visitorInput) window.removeEventListener(type, letGo)
    }
  }, [])
}
