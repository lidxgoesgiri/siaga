import { animate, useInView } from 'motion/react'
import { useLayoutEffect, useRef } from 'react'
import { useLatest } from '@/shared/hooks/use-latest'
import { EASE } from '@/shared/motion/tokens'
import { useMotion } from '../hooks/useMotion'

/**
 * A number that counts to its value from the one it shows: from zero the first time it is seen,
 * then from the old value when the value changes (a new alpha, another event). With reduced
 * motion it shows the value at once. The text is always the formatted final value for assistive
 * technology; only the visible digits move.
 */
export function CountUp({
  value,
  format,
  duration = 0.9,
  className,
  title,
}: {
  value: number
  format: (value: number) => string
  duration?: number
  className?: string
  title?: string
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const digits = useRef<HTMLSpanElement>(null)
  const shown = useRef(0)
  const formatRef = useLatest(format)
  const inView = useInView(ref, { once: true, margin: '0px 0px -10% 0px' })
  const { reducedMotion } = useMotion()

  useLayoutEffect(() => {
    const write = (v: number) => {
      shown.current = v
      if (digits.current) digits.current.textContent = formatRef.current(v)
    }
    if (reducedMotion || !inView) {
      write(reducedMotion ? value : shown.current)
      return
    }
    const controls = animate(shown.current, value, { duration, ease: EASE.out, onUpdate: write })
    return () => controls.stop()
  }, [value, inView, reducedMotion, duration, formatRef])

  return (
    <span ref={ref} className={className} title={title}>
      {/* Written by the effect above, so a count does not render React on every frame. */}
      <span ref={digits} aria-hidden="true" />
      <span className="sr-only">{format(value)}</span>
    </span>
  )
}
