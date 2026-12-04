/*
  Container scroll animation, after Aceternity UI:
  https://ui.aceternity.com/components/container-scroll-animation
  Aceternity licence: https://ui.aceternity.com/licence
  Rewritten for Siaga: `m` components for LazyMotion, Siaga surfaces, no heavy shadows. The panel
  tilts from 20deg to flat while scrolling on screens of 768 px and wider; on phones and with
  reduced motion it is flat and still.
*/
import { m, useScroll, useTransform } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { PIN_MIN_WIDTH_PX } from '@/shared/motion/tokens'

function useWide(): boolean {
  const query = `(min-width: ${PIN_MIN_WIDTH_PX}px)`
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(query).matches)
  useEffect(() => {
    const list = window.matchMedia(query)
    const onChange = () => setWide(list.matches)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [query])
  return wide
}

export function ContainerScroll({ header, children }: { header: ReactNode; children: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { reducedMotion } = useMotionPreference()
  const wide = useWide()
  const { scrollYProgress } = useScroll({ target: containerRef, offset: ['start end', 'center center'] })
  const rotateX = useTransform(scrollYProgress, [0, 1], [20, 0])
  const scale = useTransform(scrollYProgress, [0, 1], [1.04, 1])
  const tilt = wide && !reducedMotion

  return (
    <div ref={containerRef} className="relative">
      <div className="mb-10">{header}</div>
      <div style={{ perspective: tilt ? '1000px' : undefined }}>
        <m.div
          style={tilt ? { rotateX, scale } : undefined}
          className="mx-auto w-full max-w-5xl origin-bottom rounded-2xl border border-input bg-surface p-2 md:p-3"
        >
          <div className="overflow-hidden rounded-xl border border-border bg-canvas">{children}</div>
        </m.div>
      </div>
    </div>
  )
}
