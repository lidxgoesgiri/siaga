import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { cn } from '@/shared/lib/utils'

/**
 * A key phrase underlined in signal yellow. The line draws once, left to right, when the phrase
 * enters the screen; with reduced motion it is simply there. Built with a CSS transform so the
 * hero needs no animation library in the first JavaScript chunk.
 */
export function Underline({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const { reducedMotion } = useMotionPreference()
  const [drawn, setDrawn] = useState(false)

  useEffect(() => {
    const node = ref.current
    if (!node || reducedMotion) return
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setDrawn(true)
          io.disconnect()
        }
      },
      { threshold: 0.8 },
    )
    io.observe(node)
    return () => io.disconnect()
  }, [reducedMotion])

  return (
    <span ref={ref} className={cn('relative inline whitespace-nowrap', className)}>
      {children}
      <span
        aria-hidden="true"
        className={cn(
          'absolute inset-x-0 -bottom-0.5 h-0.5 origin-left bg-signal transition-transform duration-[700ms] ease-out',
          drawn || reducedMotion ? 'scale-x-100' : 'scale-x-0',
        )}
        style={{ transitionDelay: drawn ? '250ms' : undefined }}
      />
    </span>
  )
}
