import { Fragment, type CSSProperties, type ReactNode } from 'react'

/**
 * A section title whose words light up and settle one after another as it scrolls onto the
 * screen, while the lead rises under it. The movement is scroll-driven CSS (landing.css), so
 * mounting all titles at once costs the main thread nothing, and scrolling back undoes it.
 * Assistive technology gets the title in one piece. A no-break space keeps two words on one line.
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
  return (
    <div className={align === 'center' ? 'mx-auto max-w-3xl text-center' : 'max-w-3xl'}>
      <h2
        id={id}
        aria-label={title.replaceAll('\u00a0', ' ')}
        className="landing-title font-display text-4xl leading-[1.04] font-semibold text-balance sm:text-5xl lg:text-[3.5rem]"
      >
        {title.split(' ').map((word, index) => (
          <Fragment key={index}>
            <span aria-hidden="true" className="landing-title-word" style={{ '--word': index } as CSSProperties}>
              {word}
            </span>{' '}
          </Fragment>
        ))}
      </h2>
      {lead ? (
        <div className="landing-title-lead mt-5 max-w-2xl text-lg leading-relaxed text-ink-dim">{lead}</div>
      ) : null}
    </div>
  )
}
