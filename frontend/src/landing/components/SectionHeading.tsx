import { useRef, type ReactNode } from 'react'
import { useGSAP } from '@gsap/react'
import { useMotion } from '../hooks/useMotion'
import { gsap, SplitText } from '../sections/gsap'

/**
 * A section title whose words light up and settle one after another as it scrolls up the
 * screen, followed by the lead. Both are tied to the scroll position (GSAP ScrollTrigger scrub),
 * so scrolling back dims them again; the title is fully lit by the time its top is in the middle
 * of the screen. With reduced motion both are plain text.
 */
export function SectionHeading({
  id,
  title,
  lead,
  align = 'left',
}: {
  id: string
  title: string
  lead?: ReactNode
  align?: 'left' | 'center'
}) {
  const scope = useRef<HTMLDivElement>(null)
  const leadRef = useRef<HTMLDivElement>(null)
  const { reducedMotion } = useMotion()

  useGSAP(
    () => {
      if (reducedMotion) return
      const heading = scope.current?.querySelector('h2')
      if (!heading) return
      const split = SplitText.create(heading, {
        type: 'words',
        autoSplit: true,
        onSplit(self) {
          return gsap.fromTo(
            self.words,
            { opacity: 0.14, yPercent: 35 },
            {
              opacity: 1,
              yPercent: 0,
              ease: 'none',
              stagger: 0.1,
              scrollTrigger: { trigger: heading, start: 'top 92%', end: 'top 52%', scrub: true },
            },
          )
        },
      })
      // The lead is React content that can change, so it moves as one block and is never split.
      if (leadRef.current) {
        gsap.fromTo(
          leadRef.current,
          { opacity: 0, y: 28 },
          {
            opacity: 1,
            y: 0,
            ease: 'none',
            scrollTrigger: { trigger: leadRef.current, start: 'top 96%', end: 'top 62%', scrub: true },
          },
        )
      }
      return () => split.revert()
    },
    { scope, dependencies: [reducedMotion] },
  )

  return (
    <div ref={scope} className={align === 'center' ? 'mx-auto max-w-3xl text-center' : 'max-w-3xl'}>
      <h2 id={id} className="font-display text-4xl leading-[1.04] font-semibold text-balance sm:text-5xl lg:text-[3.5rem]">
        {title}
      </h2>
      {lead ? (
        <div ref={leadRef} className="mt-5 max-w-2xl text-lg leading-relaxed text-ink-dim">
          {lead}
        </div>
      ) : null}
    </div>
  )
}
