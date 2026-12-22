import type Lenis from 'lenis'
import { useEffect } from 'react'
import { useMotion } from './useMotion'

/** The running smooth scroller; null while the browser scrolls by itself. */
export const lenisControl: { current: Lenis | null } = { current: null }

/**
 * Smooth scrolling for the landing page only; the console keeps native scrolling. Lenis is loaded
 * on demand and never starts for reduced motion.
 */
export function useLenis(): void {
  const { reducedMotion } = useMotion()
  useEffect(() => {
    if (reducedMotion) return
    let cancelled = false
    let destroy = () => {}
    void import('lenis').then(({ default: Lenis }) => {
      if (cancelled) return
      const lenis = new Lenis({ autoRaf: true, anchors: true, lerp: 0.12 })
      lenisControl.current = lenis
      document.documentElement.classList.add('lenis')
      // Lenis measures the page 250 ms after it last grew. A link clicked before that would stop at the old bottom.
      const measure = () => lenis.dimensions.resize()
      window.addEventListener('click', measure, true)
      destroy = () => {
        window.removeEventListener('click', measure, true)
        lenis.destroy()
        lenisControl.current = null
        document.documentElement.classList.remove('lenis')
      }
    })
    return () => {
      cancelled = true
      destroy()
    }
  }, [reducedMotion])
}
