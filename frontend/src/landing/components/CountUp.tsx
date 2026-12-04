import { animate, useInView } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { EASE } from '@/shared/motion/tokens'

/**
 * A number that counts to its value from the previous one: from zero the first time it is seen,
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
  const inView = useInView(ref, { once: true, margin: '0px 0px -10% 0px' })
  const { reducedMotion } = useMotionPreference()
  const [shown, setShown] = useState(reducedMotion ? value : 0)
  const fromRef = useRef(reducedMotion ? value : 0)

  useEffect(() => {
    if (reducedMotion) {
      fromRef.current = value
      return
    }
    if (!inView) return
    const controls = animate(fromRef.current, value, {
      duration,
      ease: EASE.out,
      onUpdate: (v) => setShown(v),
    })
    fromRef.current = value
    return () => controls.stop()
  }, [value, inView, reducedMotion, duration])

  return (
    <span ref={ref} className={className} title={title}>
      <span aria-hidden="true">{format(reducedMotion ? value : shown)}</span>
      <span className="sr-only">{format(value)}</span>
    </span>
  )
}
