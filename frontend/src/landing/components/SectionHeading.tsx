import { useRef, type ReactNode } from 'react'
import { useGSAP } from '@gsap/react'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { gsap, SplitText } from '../sections/gsap'

/**
 * A section title that rises line by line the first time it scrolls into view, the calm
 * per-line reveal used by emergency apps. GSAP SplitText, masked lines, once. With reduced
 * motion the title is plain text.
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
  const { reducedMotion } = useMotionPreference()

  useGSAP(
    () => {
      if (reducedMotion) return
      const title = scope.current?.querySelector('h2')
      if (!title) return
      const split = SplitText.create(title, {
        type: 'lines',
        mask: 'lines',
        autoSplit: true,
        onSplit(self) {
          return gsap.from(self.lines, {
            yPercent: 105,
            duration: 0.8,
            ease: 'power3.out',
            stagger: 0.06,
            scrollTrigger: { trigger: title, start: 'top 88%', once: true },
          })
        },
      })
      return () => split.revert()
    },
    { scope, dependencies: [reducedMotion] },
  )

  return (
    <div ref={scope} className={align === 'center' ? 'mx-auto max-w-3xl text-center' : 'max-w-3xl'}>
      <h2 id={id} className="font-display text-4xl leading-[1.04] font-semibold text-balance sm:text-5xl lg:text-[3.5rem]">
        {title}
      </h2>
      {lead ? <div className="mt-5 max-w-2xl text-lg leading-relaxed text-ink-dim">{lead}</div> : null}
    </div>
  )
}
