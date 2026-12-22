import { useRef, useState } from 'react'
import { useDismiss } from '@/shared/hooks/use-dismiss'

/**
 * A term inside a sentence that opens its definition. The definition opens under the term's line
 * and spans the text block, so it cannot leave the screen; that block has to be `relative`.
 */
export function TermHint({ term, definition }: { term: string; definition: string }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  useDismiss(root, open, () => setOpen(false))
  return (
    <span ref={root}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="relative cursor-help underline decoration-dotted underline-offset-2 [text-underline-position:from-font] pointer-coarse:after:absolute pointer-coarse:after:-inset-x-3 pointer-coarse:after:-inset-y-2"
      >
        {term}
      </button>
      {/* On the page before its text, so a screen reader announces the definition as it opens. */}
      <span aria-live="polite">
        {open ? (
          <span className="absolute inset-x-0 z-10 mt-1 block rounded-md border border-input bg-surface-raised px-3 py-2 text-sm leading-normal font-normal text-ink transition-opacity duration-(--dur-micro) starting:opacity-0">
            {definition}
          </span>
        ) : null}
      </span>
    </span>
  )
}
