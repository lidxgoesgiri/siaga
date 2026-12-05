import { cn } from '@/shared/lib/utils'
import type { Provenance, Sourced } from '../data/provenance'

/**
 * The data-origin label under a chart: shown only for fixture data, with the file on hover.
 */
export function SourceNote({ source, className }: { source: Sourced<Provenance>; className?: string }) {
  const { commit, fixture } = source.data
  // Real data shows no line: the file and commit are in the README. Fixture data still says so.
  if (!fixture) return null
  return (
    <p className={cn('text-xs text-ink-dim', className)} title={`${source.file} at commit ${commit}`}>
      <span className="rounded-sm border border-ink-dim px-1.5 py-0.5 text-[11px] font-semibold text-ink">
        Fixture data, development only
      </span>
    </p>
  )
}
