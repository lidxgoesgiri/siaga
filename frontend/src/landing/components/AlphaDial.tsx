import { m } from 'motion/react'
import { useId, useRef, type KeyboardEvent } from 'react'
import { cn } from '@/shared/lib/utils'
import { DURATION_MS, EASE } from '@/shared/motion/tokens'
import { alphaLabel } from '../data/format'

export interface DialOption {
  alpha: number
  certifiable: boolean
  /** Why this alpha cannot be certified, from the calibration file. */
  reason: string | null
}

/**
 * The alpha dial: a radio group of the alphas in the calibration file. Arrow keys move between
 * all options, including the ones that cannot be certified, which stay focusable and say why;
 * focus selects an option only when it can be certified. The yellow marker slides between options.
 */
export function AlphaDial({
  options,
  value,
  onChange,
  label = 'Alpha: the largest share of urgent posts the gate may miss',
}: {
  options: DialOption[]
  value: number
  onChange: (alpha: number) => void
  label?: string
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const groupId = useId()
  const current = options.findIndex((o) => o.alpha === value)

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    let target = index
    if (delta !== 0) target = (index + delta + options.length) % options.length
    else if (event.key === 'Home') target = 0
    else if (event.key === 'End') target = options.length - 1
    else return
    event.preventDefault()
    refs.current[target]?.focus()
    if (options[target].certifiable) onChange(options[target].alpha)
  }

  const focusedReason = options.find((o) => !o.certifiable)

  return (
    <div className="flex flex-col gap-2">
      <p id={`${groupId}-label`} className="text-sm text-ink-dim">
        {label}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={`${groupId}-label`}
        className="relative inline-flex w-fit rounded-lg border border-input bg-canvas p-1"
      >
        {options.map((option, index) => {
          const selected = option.alpha === value
          const reasonId = `${groupId}-reason-${index}`
          return (
            <button
              key={option.alpha}
              ref={(node) => {
                refs.current[index] = node
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-disabled={!option.certifiable || undefined}
              aria-describedby={option.certifiable ? undefined : reasonId}
              tabIndex={selected || (current === -1 && index === 0) ? 0 : -1}
              onClick={() => option.certifiable && onChange(option.alpha)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                'relative z-0 h-10 min-w-16 rounded-md px-4 font-mono text-base font-medium tabular-nums transition-[color,transform] duration-(--dur-micro) active:scale-[0.97]',
                selected ? 'text-canvas' : option.certifiable ? 'text-ink hover:text-signal' : 'text-ink-dim line-through',
              )}
            >
              {selected ? (
                <m.span
                  layoutId={`${groupId}-marker`}
                  aria-hidden="true"
                  className="absolute inset-0 -z-10 rounded-md bg-signal"
                  transition={{ duration: DURATION_MS.emph / 1000, ease: EASE.inOut }}
                />
              ) : null}
              {alphaLabel(option.alpha)}
              {option.certifiable ? null : (
                <span id={reasonId} className="sr-only">
                  Not certified: {option.reason ?? 'not enough calibration data'}
                </span>
              )}
            </button>
          )
        })}
      </div>
      {focusedReason ? (
        <p className="text-xs text-ink-dim">
          {alphaLabel(focusedReason.alpha)} cannot be certified: {focusedReason.reason ?? 'not enough calibration data'}
        </p>
      ) : null}
    </div>
  )
}
