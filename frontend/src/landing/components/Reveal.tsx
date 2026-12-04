import { m } from 'motion/react'
import type { ReactNode } from 'react'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { DURATION_MS, EASE } from '@/shared/motion/tokens'

/** A light fade-and-rise when a block first enters the screen. Plain markup for reduced motion. */
export function Reveal({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  const { reducedMotion } = useMotionPreference()
  if (reducedMotion) return <div className={className}>{children}</div>
  return (
    <m.div
      className={className}
      initial={{ opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: '0px 0px -10% 0px' }}
      transition={{ duration: (DURATION_MS.emph * 1.5) / 1000, ease: EASE.out, delay }}
    >
      {children}
    </m.div>
  )
}
