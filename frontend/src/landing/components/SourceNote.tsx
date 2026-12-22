import { cn } from '@/shared/lib/utils'
import { sourceTitle, type Provenance, type Sourced } from '../data/provenance'

/** Marks a card that shows fixture data. Committed data is named by the hover text of its numbers. */
export function SourceNote({ source, className }: { source: Sourced<Provenance>; className?: string }) {
  if (!source.data.fixture) return null
  return (
    <p className={cn('text-xs', className)}>
      <span className="rounded-sm border border-ink-dim px-1.5 py-0.5 font-semibold text-ink" title={sourceTitle(source)}>
        Fixture data, development only
      </span>
    </p>
  )
}
