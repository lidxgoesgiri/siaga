import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/utils'

/** One landing section: an anchor, a labelled region and the page gutter. */
export function Section({
  id,
  labelledBy,
  children,
  className,
  inner,
}: {
  id: string
  labelledBy: string
  children: ReactNode
  className?: string
  inner?: string
}) {
  return (
    <section id={id} aria-labelledby={labelledBy} className={cn('relative scroll-mt-16 py-24 sm:py-32', className)}>
      <div className={cn('relative mx-auto max-w-6xl px-4 sm:px-6 lg:px-8', inner)}>{children}</div>
    </section>
  )
}

/** A method the evaluation did not run, with the reason recorded in the results. Never a number. */
export function NotRun({ name, reason, file }: { name: string; reason: string | undefined; file: string }) {
  return (
    <div className="rounded-lg border border-dashed border-input bg-surface p-5 text-sm text-ink-dim">
      <span className="font-semibold text-ink">{name}: not run.</span> {reason ?? 'No result was recorded.'}{' '}
      Source: <code className="font-mono text-ink">{file}</code>
    </div>
  )
}

/** Shown where a committed result file does not exist yet. Never a placeholder number. */
export function Pending({ file, what }: { file: string; what: string }) {
  return (
    <div className="rounded-lg border border-dashed border-input bg-surface p-5 text-sm text-ink-dim">
      {what} appears here once <code className="font-mono text-ink">{file}</code> is committed.
    </div>
  )
}
