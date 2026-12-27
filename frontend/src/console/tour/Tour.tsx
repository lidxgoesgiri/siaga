import { ArrowLeft, ArrowRight } from 'lucide-react'
import { useEffect } from 'react'
import { Button } from '@/shared/ui/button'
import type { TourStep } from './steps'

/** How many frames a jump in the recording may take to bring its draft to the screen. */
const WAIT_FRAMES = 60

export interface TourProps {
  steps: TourStep[]
  at: number
  onGo: (at: number) => void
  onEnd: () => void
  /** Leaves the recorded run for the live server. */
  onNewRun: () => void
}

/** The guided tour of a recorded run: a strip above the columns, which hides nothing of the run it is about. */
export function Tour({ steps, at, onGo, onEnd, onNewRun }: TourProps) {
  const step = steps[at] as TourStep
  const last = at === steps.length - 1

  useEffect(() => {
    let left = WAIT_FRAMES
    let frame = 0
    const show = () => {
      const place = document.querySelector(`[data-tour-place="${step.place}"]`)
      if (place) place.scrollIntoView({ block: step.end ?? 'nearest' })
      else if (left-- > 0) frame = requestAnimationFrame(show)
    }
    frame = requestAnimationFrame(show)
    return () => cancelAnimationFrame(frame)
    // The steps are written anew with every event of the run; only another step is a reason to scroll.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [at])

  return (
    <section
      aria-label="Guided tour"
      className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 border-b border-border bg-surface-raised px-4 py-3"
    >
      <div aria-live="polite" className="min-w-0 max-w-[80ch] flex-[1_1_24rem]">
        <h2 className="font-display text-xl font-semibold">
          <span className="mr-2 font-mono text-xs font-normal text-ink-dim tabular-nums">
            {at + 1} of {steps.length}
          </span>
          {step.title}
        </h2>
        <p className="mt-0.5 text-sm text-ink-dim">{step.text}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
        <Button variant="ghost" className="px-3 max-sm:mr-auto max-sm:-ml-3" onClick={onEnd}>
          End tour
        </Button>
        {at > 0 && (
          <Button onClick={() => onGo(at - 1)}>
            <ArrowLeft aria-hidden="true" />
            <span className="max-sm:sr-only">Back</span>
          </Button>
        )}
        {/* One button for all steps, so the focus stays on it. A quick click too many must not leave the run. */}
        <Button
          variant="primary"
          onClick={(event) => {
            if (!last) onGo(at + 1)
            else if (event.detail <= 1) onNewRun()
          }}
        >
          {last ? 'Try the live server' : 'Next'}
          {!last && <ArrowRight aria-hidden="true" />}
        </Button>
      </div>
    </section>
  )
}
