import type { ReactNode } from 'react'

/** The first focusable element of a page: hidden until focused, it leads past the header. */
export function SkipLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      className="sr-only rounded-md border-signal bg-primary font-semibold text-primary-foreground focus:not-sr-only focus:border focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:px-3 focus:py-2"
    >
      {children}
    </a>
  )
}
