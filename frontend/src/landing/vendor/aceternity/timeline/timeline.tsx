/*
  Timeline, after Aceternity UI: https://ui.aceternity.com/components/timeline
  Aceternity licence: https://ui.aceternity.com/licence
  Rewritten for Siaga: no demo copy or gradients, `m` components for LazyMotion, and the fill
  line grows with a scaleY transform instead of animating height. The line's end stays at 60% of
  the screen height, and a dot fills once it is above that. Reduced motion: full line, full dots.
*/
import { m, useScroll, useTransform } from 'motion/react'
import { useRef, type ReactNode } from 'react'
import { useMotion } from '../../../hooks/useMotion'
import { DURATION_MS } from '@/shared/motion/tokens'

export interface TimelineEntry {
  title: string
  content: ReactNode
}

export function Timeline({ data }: { data: TimelineEntry[] }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { reducedMotion } = useMotion()
  const { scrollYProgress } = useScroll({ target: containerRef, offset: ['start 60%', 'end 60%'] })
  const scaleY = useTransform(scrollYProgress, [0, 1], [0, 1])

  return (
    <div ref={containerRef} className="relative">
      <div aria-hidden="true" className="absolute top-0 bottom-0 left-[7px] w-0.5 bg-border">
        {reducedMotion ? (
          <div className="absolute inset-0 bg-ink-dim" />
        ) : (
          <m.div className="absolute inset-0 origin-top bg-ink-dim" style={{ scaleY }} />
        )}
      </div>
      <ol className="flex flex-col gap-12">
        {data.map((item) => (
          <li key={item.title} className="relative grid gap-3 pl-10 md:grid-cols-[14rem_1fr] md:gap-10">
            <span
              aria-hidden="true"
              className="absolute top-2.5 left-[3px] size-2.5 rounded-full border border-input bg-canvas"
            >
              {reducedMotion ? (
                <span className="absolute -inset-px rounded-full bg-ink" />
              ) : (
                <m.span
                  className="absolute -inset-px rounded-full bg-ink"
                  initial={{ opacity: 0 }}
                  whileInView={{ opacity: 1 }}
                  viewport={{ margin: '10000px 0px -40% 0px' }}
                  transition={{ duration: DURATION_MS.ui / 1000 }}
                />
              )}
            </span>
            <h3 className="font-display text-2xl leading-tight font-semibold text-ink">{item.title}</h3>
            <div className="text-ink-dim">{item.content}</div>
          </li>
        ))}
      </ol>
    </div>
  )
}
