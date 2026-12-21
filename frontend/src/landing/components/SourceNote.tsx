import { cn } from '@/shared/lib/utils'
import { shortCommit, sourceTitle, type Provenance, type Sourced } from '../data/provenance'
import { REPO_URL } from '../links'

/** A commit by its short hash, open on GitHub. */
export function CommitLink({ commit }: { commit: string }) {
  return (
    <a href={`${REPO_URL}/commit/${commit}`} className="text-ink underline underline-offset-2">
      commit <span className="font-mono">{shortCommit(commit)}</span>
    </a>
  )
}

/** Where a card's numbers come from: the committed file and its commit, or a badge for fixture data. */
export function SourceNote({ source, className }: { source: Sourced<Provenance>; className?: string }) {
  const { commit, fixture } = source.data
  return (
    <p className={cn('text-xs text-ink-dim', className)}>
      {fixture ? (
        <span className="rounded-sm border border-ink-dim px-1.5 py-0.5 font-semibold text-ink" title={sourceTitle(source)}>
          Fixture data, development only
        </span>
      ) : (
        <>
          Source: <span className="font-mono wrap-anywhere">{source.file}</span>, <CommitLink commit={commit} />
        </>
      )}
    </p>
  )
}
