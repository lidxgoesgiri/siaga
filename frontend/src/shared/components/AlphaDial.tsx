import { Lock } from 'lucide-react'
import { useId, useRef, useState, type KeyboardEvent } from 'react'
import type { Alpha } from '@/contract'
import { formatAlpha } from '@/shared/lib/labels'
import { cn } from '@/shared/lib/utils'

/** One stop of the dial. AlphaOption from the contract fits; so does a calibration-derived object. */
export interface AlphaDialOption {
  alpha: Alpha
  selectable: boolean
  /** Why the alpha cannot be certified; shown under the dial when the option has focus. */
  reason: string | null
}

export interface AlphaDialProps {
  options: readonly AlphaDialOption[]
  value: Alpha
  onChange: (alpha: Alpha) => void
  /** Visible label of the radiogroup. */
  label?: string
  /** The whole dial is off (e.g. a recorded run); the reason is shown under it. */
  disabledReason?: string | null
  className?: string
}

/**
 * The α dial, shared by the landing page and the console: a radiogroup driven by arrow keys.
 * Tab enters at the selected option; arrows move and select. An option that cannot be certified
 * stays focusable (aria-disabled), keeps the selection unchanged and explains why.
 */
export function AlphaDial({ options, value, onChange, label = 'Missed-urgent limit α', disabledReason = null, className }: AlphaDialProps) {
  const id = useId()
  const refs = useRef<(HTMLButtonElement | null)[]>([])
  const [focused, setFocused] = useState<Alpha | null>(null)
  const focusedOption = options.find((o) => o.alpha === focused)
  const note = disabledReason ?? (focusedOption && !focusedOption.selectable ? focusedOption.reason : null)
  const unavailable = options.filter((o) => !o.selectable)

  const choose = (option: AlphaDialOption) => {
    if (disabledReason || !option.selectable || option.alpha === value) return
    onChange(option.alpha)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key]
    let next: number | null = null
    if (step !== undefined) next = (index + step + options.length) % options.length
    if (event.key === 'Home') next = 0
    if (event.key === 'End') next = options.length - 1
    if (next === null) return
    event.preventDefault()
    refs.current[next]?.focus()
    const option = options[next]
    if (option) choose(option)
  }

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <span id={`${id}-label`} className="text-xs font-semibold text-ink-dim">
        {label}
      </span>
      <div
        role="radiogroup"
        aria-labelledby={`${id}-label`}
        aria-describedby={note ? `${id}-note` : undefined}
        aria-disabled={disabledReason ? true : undefined}
        className="grid auto-cols-fr grid-flow-col gap-2"
      >
        {options.map((option, index) => {
          const selected = option.alpha === value
          const locked = disabledReason ? !selected : !option.selectable
          return (
            <button
              key={option.alpha}
              ref={(node) => {
                refs.current[index] = node
              }}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-disabled={!option.selectable || disabledReason ? true : undefined}
              aria-describedby={!option.selectable && option.reason ? `${id}-reason-${index}` : undefined}
              tabIndex={selected ? 0 : -1}
              onClick={() => choose(option)}
              onKeyDown={(event) => onKeyDown(event, index)}
              onFocus={() => setFocused(option.alpha)}
              onBlur={() => setFocused(null)}
              className={cn(
                'relative flex h-9 items-center justify-center gap-1.5 overflow-hidden rounded-md border font-mono text-sm font-medium tabular-nums pointer-coarse:min-h-11',
                selected
                  ? 'border-input bg-surface-raised text-ink'
                  : locked
                    ? 'cursor-not-allowed border-border bg-canvas text-ink-dim'
                    : 'border-input bg-surface text-ink-dim hover:text-ink',
              )}
            >
              {locked && <Lock aria-hidden="true" className="size-3.5" />}
              {formatAlpha(option.alpha)}
              {locked && <span className="sr-only">{disabledReason ? ' (locked)' : ' (cannot be certified)'}</span>}
              {/* The selected stop carries the τ line in miniature. */}
              <span
                aria-hidden="true"
                className={cn(
                  'absolute inset-x-0 bottom-0 h-0.5 origin-left bg-signal transition-[transform,opacity] duration-[var(--dur-emph)] ease-in-out',
                  selected ? 'scale-x-100 opacity-100' : 'scale-x-0 opacity-0',
                )}
              />
              {!option.selectable && option.reason && (
                <span id={`${id}-reason-${index}`} hidden>
                  {option.reason}
                </span>
              )}
            </button>
          )
        })}
      </div>
      <p id={`${id}-note`} className="min-h-[1.4em] text-xs text-ink-dim" aria-live="polite">
        {note ?? (unavailable.length > 0 && !disabledReason ? `${unavailable.map((o) => formatAlpha(o.alpha)).join(', ')} cannot be certified; focus it to see why.` : '')}
      </p>
    </div>
  )
}
