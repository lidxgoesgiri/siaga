import { m, useScroll, useTransform } from 'motion/react'
import { useRef, type ReactNode } from 'react'
import { useMotion } from '../hooks/useMotion'

/**
 * A block that rises, grows to full size and fades in as it scrolls into view, tied to the scroll
 * position: scrolling back runs it backwards. It is in place once its top is a third of the way up
 * the screen. Plain markup for reduced motion.
 */
export function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const { reducedMotion } = useMotion()
  const ref = useRef<HTMLDivElement>(null)
  const { scrollYProgress } = useScroll({ target: ref, offset: ['start end', 'start 0.66'] })
  const opacity = useTransform(scrollYProgress, [0, 0.7], [0, 1])
  const y = useTransform(scrollYProgress, [0, 1], [72, 0])
  const scale = useTransform(scrollYProgress, [0, 1], [0.96, 1])
  if (reducedMotion) {
    return (
      <div ref={ref} className={className}>
        {children}
      </div>
    )
  }
  return (
    <m.div ref={ref} className={className} style={{ opacity, y, scale }}>
      {children}
    </m.div>
  )
}
