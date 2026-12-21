/*
  Infinite moving cards, after Aceternity UI (https://ui.aceternity.com/components/infinite-moving-cards),
  installed with `shadcn add @aceternity/infinite-moving-cards`. Aceternity licence:
  https://ui.aceternity.com/licence.

  Rewritten for Siaga: the items are rendered twice in markup (the copy is aria-hidden) instead
  of cloned through the DOM; motion is a CSS animation (.landing-strip in landing.css) that
  pauses on hover and on focus, and stops for reduced motion, when the strip becomes a plain
  horizontal scroller. The strip itself takes focus, so a keyboard can pause or scroll it; its
  faded edges go while it has focus, because the fade would cut the focus ring. Siaga colours,
  no demo content.
*/
import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/shared/lib/utils'

export interface MovingItem {
  key: string
  content: ReactNode
}

export function InfiniteMovingCards({
  items,
  seconds = 90,
  label,
  className,
}: {
  items: MovingItem[]
  /** Seconds for one full pass. */
  seconds?: number
  label: string
  className?: string
}) {
  const card = 'w-[19rem] shrink-0 rounded-lg border border-border bg-surface px-4 py-3 sm:w-[22rem]'
  return (
    <div
      role="group"
      aria-roledescription="marquee"
      aria-label={label}
      tabIndex={0}
      className={cn(
        'landing-strip-host relative overflow-hidden focus-visible:[mask-image:none] motion-safe:[mask-image:linear-gradient(to_right,transparent,black_8%,black_92%,transparent)] motion-reduce:overflow-x-auto',
        className,
      )}
      style={{ '--strip-duration': `${seconds}s` } as CSSProperties}
    >
      <div className="landing-strip flex w-max gap-4 py-2">
        <ul className="flex gap-4">
          {items.map((item) => (
            <li key={item.key} className={card}>
              {item.content}
            </li>
          ))}
        </ul>
        <ul aria-hidden="true" className="flex gap-4 motion-reduce:hidden">
          {items.map((item) => (
            <li key={item.key} className={card}>
              {item.content}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
