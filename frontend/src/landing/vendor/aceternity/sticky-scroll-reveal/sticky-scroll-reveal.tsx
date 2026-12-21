/*
  Sticky scroll reveal, after Aceternity UI (https://ui.aceternity.com/components/sticky-scroll-reveal),
  installed with `shadcn add @aceternity/sticky-scroll-reveal`. Aceternity licence:
  https://ui.aceternity.com/licence.

  Rewritten for Siaga as the landing page's only pinned section: the page itself scrolls (no
  inner scroll box), the visual on the right sticks while the steps on the left pass, and the
  active step comes from an IntersectionObserver band in the middle of the screen. No colour
  cycling or gradients. Numbers under the visual go straight to a step. Below 768 px and with
  reduced motion there is no pin: each step is followed by its own visual, in order, without
  transitions.
*/
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { cn } from '@/shared/lib/utils'
import { PIN_MIN_WIDTH_PX } from '@/shared/motion/tokens'
import { lenisControl } from '../../../hooks/useLenis'

export interface StickyStep {
  title: string
  body: ReactNode
}

function useWideScreen(): boolean {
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

export function StickyScroll({
  steps,
  visual,
  pinned,
}: {
  steps: StickyStep[]
  /** The visual for a step. `still` is true where it must render in its final state at once. */
  visual: (index: number, still: boolean) => ReactNode
  /** False for reduced motion. */
  pinned: boolean
}) {
  const wide = useWideScreen()
  const pin = pinned && wide
  const [active, setActive] = useState(0)
  const stepRefs = useRef<(HTMLLIElement | null)[]>([])

  useEffect(() => {
    if (!pin) return
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(Number((entry.target as HTMLElement).dataset.step))
        }
      },
      { rootMargin: '-45% 0px -45% 0px' },
    )
    for (const node of stepRefs.current) if (node) io.observe(node)
    return () => io.disconnect()
  }, [pin, steps.length])

  const goTo = (index: number) => {
    // A smooth scroll under way would carry on and leave the step.
    lenisControl.current?.reset()
    stepRefs.current[index]?.scrollIntoView({ block: 'center' })
  }

  if (!pin) {
    return (
      <ol className="flex flex-col gap-14">
        {steps.map((step, index) => (
          <li key={step.title} className="flex flex-col gap-5">
            <StepText index={index} step={step} active />
            <div className="max-w-2xl rounded-xl border border-border bg-surface p-3">{visual(index, true)}</div>
          </li>
        ))}
      </ol>
    )
  }

  return (
    <div className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] gap-12">
      <ol>
        {steps.map((step, index) => (
          <li
            key={step.title}
            ref={(node) => {
              stepRefs.current[index] = node
            }}
            data-step={index}
            className="flex min-h-[72vh] items-center first:min-h-[50vh] first:items-start last:min-h-[60vh]"
          >
            <StepText index={index} step={step} active={index === active} />
          </li>
        ))}
      </ol>
      <div className="relative">
        <div className="sticky top-[max(4.5rem,calc(50vh-13rem))] rounded-xl border border-border bg-surface p-3">
          {/* One visual stays mounted, so its parts move between steps instead of cross-fading. */}
          {visual(active, false)}
          <ol aria-label="Go to step" className="mt-2 flex gap-1">
            {steps.map((step, index) => (
              <li key={step.title}>
                <button
                  type="button"
                  aria-current={index === active ? 'step' : undefined}
                  onClick={() => goTo(index)}
                  className="size-9 rounded-md border border-transparent font-mono text-sm text-ink-dim tabular-nums transition-colors duration-(--dur-micro) hover:text-ink aria-[current=step]:border-input aria-[current=step]:bg-surface-raised aria-[current=step]:text-ink pointer-coarse:size-11"
                >
                  {stepNumber(index)}
                  <span className="sr-only"> {step.title}</span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      </div>
    </div>
  )
}

const stepNumber = (index: number) => String(index + 1).padStart(2, '0')

function StepText({ index, step, active }: { index: number; step: StickyStep; active: boolean }) {
  return (
    <div className="max-w-md">
      <p className={cn('font-mono text-sm tabular-nums', active ? 'text-ink' : 'text-ink-dim')}>
        {stepNumber(index)}
      </p>
      <h3
        className={cn(
          'mt-2 font-display text-3xl font-semibold transition-colors duration-(--dur-ui) sm:text-4xl',
          active ? 'text-ink' : 'text-ink-dim',
        )}
      >
        {step.title}
      </h3>
      <div className="mt-4 text-base leading-relaxed text-ink-dim sm:text-lg">{step.body}</div>
    </div>
  )
}
