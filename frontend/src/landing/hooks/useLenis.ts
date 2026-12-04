import { useEffect } from 'react'
import { useMotionPreference } from '@/shared/motion/motion-preference'

/**
 * Smooth scrolling for the landing page only; the console keeps native scrolling. Lenis is loaded
 * on demand and never starts for reduced motion.
 */
export function useLenis(): void {
  const { reducedMotion } = useMotionPreference()
  useEffect(() => {
    if (reducedMotion) return
    let cancelled = false
    let destroy = () => {}
    void import('lenis').then(({ default: Lenis }) => {
      if (cancelled) return
      const lenis = new Lenis({ autoRaf: true, anchors: true, lerp: 0.12 })
      document.documentElement.classList.add('lenis')
      destroy = () => {
        lenis.destroy()
        document.documentElement.classList.remove('lenis')
      }
    })
    return () => {
      cancelled = true
      destroy()
    }
  }, [reducedMotion])
}
