import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/utils'

export interface ThresholdLineProps {
  /** Mono label at the left end, e.g. "limit 5%". */
  label: ReactNode
  /** Text for screen readers, e.g. "Threshold line: messages above are read by people". */
  description?: string
  className?: string
  /** Sets view-transition-name: threshold, so the landing hero's line can morph into this one. */
  viewTransition?: boolean
}

/** The τ line: a 2px rule in the signal color with square ends and a mono label at its left end. */
export function ThresholdLine({ label, description, className, viewTransition = false }: ThresholdLineProps) {
  return (
    <div
      role="separator"
      aria-label={description}
      className={cn('flex items-center gap-2', className)}
      style={viewTransition ? { viewTransitionName: 'threshold' } : undefined}
    >
      <span className="shrink-0 font-mono text-xs text-ink tabular-nums">{label}</span>
      <span aria-hidden="true" className="h-0.5 flex-1 bg-signal" />
    </div>
  )
}
