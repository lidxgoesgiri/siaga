import { ChevronDown } from 'lucide-react'
import type { ReactNode } from 'react'

/** Details behind their title, closed at first. The summary's own content comes in reading order. */
export function Fold({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  return (
    <details className="group">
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
