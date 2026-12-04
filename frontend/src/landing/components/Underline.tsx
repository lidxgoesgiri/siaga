import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMotion } from '../hooks/useMotion'
import { cn } from '@/shared/lib/utils'

/**
 * A key phrase underlined in signal yellow. The line draws once, left to right, when the phrase
 * enters the screen; with reduced motion it is simply there. Built with a CSS transform so the
 * hero needs no animation library in the first JavaScript chunk.
 */
export function Underline({ children, className }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const { reducedMotion } = useMotion()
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

  // A background-image underline, so a phrase that wraps keeps its line on every row.
  return (
    <span
      ref={ref}
      className={cn(
        'bg-[linear-gradient(var(--signal),var(--signal))] bg-[position:0_100%] bg-no-repeat pb-0.5 [box-decoration-break:clone] transition-[background-size] duration-[700ms] ease-out',
        drawn || reducedMotion ? 'bg-[length:100%_2px]' : 'bg-[length:0%_2px]',
        className,
      )}
      style={{ transitionDelay: drawn ? '250ms' : undefined }}
    >
      {children}
    </span>
  )
}
