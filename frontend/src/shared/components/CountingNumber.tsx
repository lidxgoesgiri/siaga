import { animate } from 'motion/react'
import { useLayoutEffect, useRef } from 'react'
import { COUNTER_MAX_HZ, EASE } from '@/shared/motion/tokens'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { useLatest } from '@/shared/hooks/use-latest'
import { useThrottledValue } from '@/shared/hooks/use-throttled-value'
import { cn } from '@/shared/lib/utils'

export interface CountingNumberProps {
  value: number
  format?: (value: number) => string
  /** Count duration in ms; 300 for report counts, 360 for an alpha change. */
  durationMs?: number
  className?: string
}

const defaultFormat = (n: number) => Math.round(n).toLocaleString('en-US')

/**
 * A number that counts to its new value, in mono with tabular figures. Updates at most four
 * times a second; with reduced motion (or paused motion) the number swaps at once.
 */
export function CountingNumber({ value, format = defaultFormat, durationMs = 300, className }: CountingNumberProps) {
  const { animate: canAnimate } = useMotionPreference()
  const shown = useThrottledValue(value, 1000 / COUNTER_MAX_HZ)
  const ref = useRef<HTMLSpanElement>(null)
  // NaN makes the first run write the text without counting.
  const from = useRef(Number.NaN)
  const formatRef = useLatest(format)

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const start = from.current
    from.current = shown
    if (!canAnimate || start === shown || !Number.isFinite(start)) {
      node.textContent = formatRef.current(shown)
      return
    }
    const controls = animate(start, shown, {
      duration: durationMs / 1000,
      ease: EASE.out,
      onUpdate: (latest) => {
        node.textContent = formatRef.current(latest)
      },
    })
    return () => controls.stop()
  }, [shown, canAnimate, durationMs, formatRef])

  return (
    // The text is written by the effect above, so React and the animation never fight over it.
    <span ref={ref} className={cn('font-mono tabular-nums', className)} />
  )
}
