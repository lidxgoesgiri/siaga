import type { Origin } from '@/contract'
import { originText } from '@/shared/lib/labels'
import { cn } from '@/shared/lib/utils'

export interface OriginLabelProps {
  origin: Origin
  /** Cards of a recorded run read "fallback: recorded run". */
  recorded?: boolean
  className?: string
}

/** Where a piece of data came from: live, replay, cache or fallback. Cyan, never red, never pulsing. */
export function OriginLabel({ origin, recorded = false, className }: OriginLabelProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center rounded-[2px] border border-verify px-1.5 text-xs leading-[1.3] font-semibold text-verify',
        className,
      )}
    >
      <span className="sr-only">Data origin: </span>
      {originText(origin, recorded)}
    </span>
  )
}
