import { ChevronDown } from 'lucide-react'
import type { ReactNode } from 'react'

/** Details behind their title, closed at first. The summary's own content comes in reading order. */
export function Fold({
  summary,
  children,
  onToggle,
}: {
  summary: ReactNode
  children: ReactNode
  /** For details that are worth building only while somebody reads them. */
  onToggle?: (open: boolean) => void
}) {
  return (
    <details className="group" onToggle={(event) => onToggle?.(event.currentTarget.open)}>
      <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-sm pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        {summary}
        <ChevronDown
          aria-hidden="true"
          className="ml-auto size-4 shrink-0 text-ink-dim transition-transform duration-[var(--dur-micro)] group-open:rotate-180"
        />
      </summary>
      {children}
    </details>
  )
}
