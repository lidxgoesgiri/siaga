/*
  Timeline, after Aceternity UI: https://ui.aceternity.com/components/timeline
  Aceternity licence: https://ui.aceternity.com/licence
  Rewritten for Siaga: no demo copy or gradients, `m` components for LazyMotion, and the fill
  line grows with a scaleY transform instead of animating height. Reduced motion: full line.
*/
import { m, useScroll, useTransform } from 'motion/react'
import { useRef, type ReactNode } from 'react'
import { useMotionPreference } from '@/shared/motion/motion-preference'

export interface TimelineEntry {
  title: string
  content: ReactNode
}

export function Timeline({ data }: { data: TimelineEntry[] }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { reducedMotion } = useMotionPreference()
  const { scrollYProgress } = useScroll({ target: containerRef, offset: ['start 70%', 'end 50%'] })
  const scaleY = useTransform(scrollYProgress, [0, 1], [0, 1])

  return (
    <div ref={containerRef} className="relative">
      <div aria-hidden="true" className="absolute top-0 bottom-0 left-[7px] w-0.5 bg-border">
        {reducedMotion ? (
          <div className="absolute inset-0 bg-signal" />
        ) : (
          <m.div className="absolute inset-0 origin-top bg-signal" style={{ scaleY }} />
        )}
      </div>
      <ol className="flex flex-col gap-12">
        {data.map((item) => (
          <li key={item.title} className="relative grid gap-3 pl-10 md:grid-cols-[14rem_1fr] md:gap-10">
            <span
              aria-hidden="true"
              className="absolute top-1.5 left-0 size-4 rounded-full border-2 border-signal bg-canvas"
            />
            <h3 className="font-display text-2xl leading-tight font-semibold text-ink">{item.title}</h3>
            <div className="text-ink-dim">{item.content}</div>
          </li>
        ))}
      </ol>
    </div>
  )
}
