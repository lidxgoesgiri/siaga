import { useState } from 'react'
import { Link } from 'react-router'
import { cn } from '@/shared/lib/utils'
import { useMotion } from '../hooks/useMotion'
import { alphaLabel, count, eventName, percent } from '../data/format'
import type { HeroState } from '../data/useHeroSample'
import { SourceNote } from '../components/SourceNote'
import { TermHint } from '../components/TermHint'
import { sourceTitle } from '../data/provenance'
import { TERMS } from '../data/terms'
import { CONSOLE_HREF, LINKS, OWN_MESSAGES_HREF, TOUR_HREF } from '../links'
import { HealthPill } from './HealthPill'
import { HeroFlow } from './HeroFlow'
import { buildDots, countsAt, finalCounts, INITIAL_ELAPSED_MS, type FlowCounts } from './flow'

const TEXT_LINK = 'text-ink underline underline-offset-4 hover:text-ink-dim'

export function Hero({ state }: { state: HeroState }) {
  return (
    <section aria-labelledby="hero-title" className="relative">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 pt-10 pb-16 sm:px-6 md:pt-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-12 lg:px-8 lg:pt-20">
        <div className="landing-hero-copy flex flex-col items-start gap-6">
          <h1
            id="hero-title"
            className="max-w-[14ch] font-display text-[3.25rem] leading-[0.98] font-semibold tracking-[-0.01em] text-balance sm:text-7xl lg:text-[5.25rem]"
          >
            The calls for help, found in the flood.
          </h1>
          <p className="relative max-w-[34rem] text-lg leading-relaxed text-ink-dim sm:text-xl">
            Siaga puts the urgent posts first, and two AI agents turn them into the next assignment: one drafts it, code
            checks it, the other reviews it, a person approves. You choose how many urgent posts may be missed,{' '}
            <strong className="font-medium text-ink">at most 2%, 5% or 10%, with 95% confidence</strong>.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to={CONSOLE_HREF}
              viewTransition
              className="inline-flex h-12 items-center rounded-md border border-signal bg-primary px-6 font-semibold text-primary-foreground transition-[opacity,transform] duration-(--dur-micro) ease-out hover:opacity-90 active:scale-[0.98]"
            >
              Open live console
            </Link>
            <Link
              to={TOUR_HREF}
              viewTransition
              className="inline-flex h-12 items-center rounded-md border border-input bg-surface px-5 font-semibold text-ink transition-colors duration-(--dur-micro) hover:bg-surface-raised"
            >
              Take the tour
            </Link>
            <p className="w-full text-ink-dim">
              Or{' '}
              {LINKS.video ? (
                <>
                  <a href={LINKS.video} className={TEXT_LINK}>
                    watch the demo video
                  </a>{' '}
                  or{' '}
                </>
              ) : null}
              <Link to={OWN_MESSAGES_HREF} viewTransition className={TEXT_LINK}>
                sort messages of your own
              </Link>
              , up to 300 at a time.
            </p>
          </div>
          <HealthPill />
        </div>

        <HeroFigure state={state} />
      </div>
    </section>
  )
}

/** Room for the counters and the caption below the figure, held while the data loads, so nothing moves. */
const CAPTION_SPACE = 'min-h-[14.75rem] min-[375px]:min-h-[11rem] sm:min-h-[9.5rem]'

function HeroFigure({ state }: { state: HeroState }) {
  const { animate, reducedMotion } = useMotion()
  const [counts, setCounts] = useState<FlowCounts | null>(null)
  const [lineY, setLineY] = useState<number | null>(null)

  if (state.status !== 'ready') {
    return (
      <figure className="flex w-full flex-col gap-3">
        <div className="relative aspect-[5/4] w-full rounded-xl border border-border bg-surface sm:aspect-[16/11]">
          <div aria-hidden="true" className="absolute inset-x-0 top-1/2 h-0.5 bg-signal/70" />
        </div>
        <figcaption className={cn(CAPTION_SPACE, 'text-sm text-ink-dim')}>
          {state.status === 'loading'
            ? 'Loading the sample replay…'
            : 'The sample replay could not be loaded. Reload the page to try again.'}
        </figcaption>
      </figure>
    )
  }

  const { source } = state
  const sample = source.data
  const messages = sample.messages
  const total = finalCounts(messages)
  // Until the canvas reports its own, the counters are those of the frame it opens on.
  const shown = reducedMotion ? total : (counts ?? countsAt(buildDots(messages), INITIAL_ELAPSED_MS))
  const nP0 = messages.filter((m) => m.is_p0).length
  const name = sample.event_name || eventName(sample.event)

  return (
    <figure aria-describedby="hero-figure-caption" className="landing-hero-figure flex w-full flex-col gap-3">
      <div className="relative aspect-[5/4] w-full overflow-hidden rounded-xl border border-border bg-surface sm:aspect-[16/11]">
        <HeroFlow
          messages={messages}
          animate={animate}
          reducedMotion={reducedMotion}
          onCounts={setCounts}
          onLineY={setLineY}
        />
        <FlowLabels lineY={lineY} />
      </div>

      <div className={cn(CAPTION_SPACE, 'flex flex-col gap-3')}>
        <dl title={sourceTitle(source)} className="grid grid-cols-3 gap-x-6 gap-y-1" aria-hidden="true">
          <Counter label="Scanned" value={count(shown.scanned)} />
          <Counter label="Read by people" value={count(shown.read)} />
          <Counter label="Urgent missed" value={count(shown.missed)} tone={shown.missed > 0 ? 'emergency' : undefined} />
        </dl>

        <p id="hero-figure-caption" className="relative text-sm leading-relaxed text-ink-dim">
          {count(messages.length)} real posts from {name}, sorted by a model that never saw this event, with the limit at{' '}
          {alphaLabel(sample.alpha)}. The higher a dot, the more urgent it looks to the model. Red marks the posts that were{' '}
          <TermHint term="urgent" definition={TERMS.urgent} />; a ringed red dot under the line is one it missed.
          <span className="sr-only">
            {' '}
            Final counts: {count(total.scanned)} posts scanned, {count(total.read)} read by people (
            {percent(total.read / Math.max(total.scanned, 1))}), {count(total.missed)} of {count(nP0)} urgent posts missed.
          </span>
        </p>
        <SourceNote source={source} />
      </div>
    </figure>
  )
}

function Counter({ label, value, tone }: { label: string; value: string; tone?: 'emergency' }) {
  return (
    <div className="flex flex-col">
      <dt className="text-xs text-ink-dim">{label}</dt>
      <dd className={`font-mono text-2xl font-medium tabular-nums ${tone === 'emergency' ? 'text-emergency' : 'text-ink'}`}>
        {value}
      </dd>
    </div>
  )
}

/** Text over the canvas. The threshold line is a DOM element so it can morph into the console. */
function FlowLabels({ lineY }: { lineY: number | null }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 text-xs">
      <span className="absolute top-2.5 left-3 text-ink-dim">score, log scale</span>
      <span className="absolute top-2.5 right-3 text-ink">Read by people</span>
      <span className="absolute right-3 bottom-2.5 text-ink-dim">Set aside</span>
      {lineY === null ? null : <ThresholdLine y={lineY} />}
    </div>
  )
}

function ThresholdLine({ y }: { y: number }) {
  return (
    <div className="threshold-line absolute inset-x-0" style={{ top: y - 1 }}>
      <div className="h-0.5 w-full bg-signal" />
    </div>
  )
}
