import { cn } from '@/shared/lib/utils'
import type { Provenance, Sourced } from '../data/provenance'
import { shortCommit } from '../data/provenance'
import { fileUrl } from '../links'

/**
 * The data-origin label under every chart and number: which committed file, at which commit.
 * Cyan is reserved for evidence, and this is where the evidence lives.
 */
export function SourceNote({ source, className }: { source: Sourced<Provenance>; className?: string }) {
  const { commit, fixture } = source.data
  return (
    <p className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-dim', className)}>
      <span>Source:</span>
      <a
        href={fileUrl(source.file, commit)}
        className="font-mono text-verify underline decoration-verify/40 underline-offset-2 hover:decoration-verify"
        title={`${source.file} at commit ${commit}`}
      >
        {source.file}
      </a>
      <span className="font-mono">commit {shortCommit(commit)}</span>
      {fixture ? (
        <span className="rounded-sm border border-ink-dim px-1.5 py-0.5 text-[11px] font-semibold text-ink">
          Fixture data, development only
        </span>
      ) : null}
    </p>
  )
}
