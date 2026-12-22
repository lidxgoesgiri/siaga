import type { ReactNode } from 'react'
import { cn } from '@/shared/lib/utils'

/**
 * One landing section: an anchor, a labelled region and the page gutter. `backdrop` sits behind
 * the content, across the full width of the page.
 */
export function Section({
  id,
  labelledBy,
  children,
  className,
  inner,
  backdrop,
}: {
  id: string
  labelledBy: string
  children: ReactNode
  className?: string
  inner?: string
  backdrop?: ReactNode
}) {
  return (
    <section id={id} aria-labelledby={labelledBy} className={cn('relative py-24 sm:py-32', className)}>
      {backdrop}
      <div className={cn('relative mx-auto max-w-6xl px-4 sm:px-6 lg:px-8', inner)}>{children}</div>
    </section>
  )
}

/** Shown where a result file is missing or did not load. Never a placeholder number. */
export function Pending({ file, what }: { file: string; what: string }) {
  return (
    <div data-file={file} className="rounded-lg border border-dashed border-input bg-surface p-5 text-sm text-ink-dim">
      {what} could not be loaded. Reload the page to try again.
    </div>
  )
}
