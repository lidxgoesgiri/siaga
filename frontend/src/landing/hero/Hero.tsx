import { useState } from 'react'
import { Link } from 'react-router'
import { Pause, Play } from 'lucide-react'
import { useMotion } from '../hooks/useMotion'
import { alphaLabel, count, eventName, percent } from '../data/format'
import type { HeroState } from '../data/useHeroSample'
import { SourceNote } from '../components/SourceNote'
import { Underline } from '../components/Underline'
import { consoleHref, LINKS } from '../links'
import { HealthPill } from './HealthPill'
import { HeroFlow } from './HeroFlow'
import { finalCounts, type FlowCounts } from './flow'

export function Hero({ state }: { state: HeroState }) {
  const event = state.status === 'ready' ? state.source.data.event : null

  return (
    <section aria-labelledby="hero-title" className="relative">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 pt-10 pb-16 sm:px-6 md:pt-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)] lg:gap-12 lg:px-8 lg:pt-20">
        <div className="flex flex-col items-start gap-6">
          <h1
            id="hero-title"
            className="max-w-[14ch] font-display text-[3.25rem] leading-[0.98] font-semibold tracking-[-0.01em] text-balance sm:text-7xl lg:text-[5.25rem]"
          >
            The calls for help, found in the flood.
          </h1>
          <p className="max-w-[34rem] text-lg leading-relaxed text-ink-dim sm:text-xl">
            Siaga sorts disaster posts as they arrive and bounds how many urgent ones it misses:{' '}
            <Underline className="text-ink">at most α, with 95% confidence</Underline>, checked live.
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              to={consoleHref(event)}
              viewTransition
              className="inline-flex h-12 items-center rounded-md bg-signal px-6 font-semibold text-canvas transition-[opacity,transform] duration-(--dur-micro) ease-out hover:opacity-90 active:scale-[0.98]"
            >
              Open live console
            </Link>
            {LINKS.video ? (
              <a
                href={LINKS.video}
                className="inline-flex h-12 items-center rounded-md border border-input bg-surface px-5 font-semibold text-ink transition-colors duration-(--dur-micro) hover:bg-surface-raised"
              >
                Watch the demo video
              </a>
            ) : (
              <span className="inline-flex h-12 items-center px-1 text-sm text-ink-dim">
                Demo video: published with the submission
              </span>
            )}
          </div>
          <HealthPill />
        </div>

        <HeroFigure state={state} />
      </div>
    </section>
  )
}

function HeroFigure({ state }: { state: HeroState }) {
  const { animate, reducedMotion } = useMotion()
  const [localPaused, setLocalPaused] = useState(false)
  const [counts, setCounts] = useState<FlowCounts>({ scanned: 0, read: 0, missed: 0 })
  const [lineY, setLineY] = useState<number | null>(null)

  if (state.status !== 'ready') {
    // Same box and the same reserved height below it as the loaded figure, so nothing moves.
    return (
      <figure className="flex w-full flex-col gap-3">
        <div className="relative aspect-[5/4] w-full rounded-xl border border-border bg-surface sm:aspect-[16/11]">
          <div aria-hidden="true" className="absolute inset-x-0 top-1/2 h-0.5 bg-signal/70" />
        </div>
        <figcaption className="min-h-[13.5rem] text-sm text-ink-dim sm:min-h-[11rem]">
          {state.status === 'loading'
            ? 'Loading the hero sample.'
            : 'The hero sample (frontend/public/data/hero-sample.json) is not published yet.'}
        </figcaption>
      </figure>
    )
  }

  const { source } = state
  const sample = source.data
  const messages = sample.messages
  const total = finalCounts(messages)
  const shown = reducedMotion ? total : counts
  const nP0 = messages.filter((m) => m.is_p0).length
  const name = sample.event_name || eventName(sample.event)
  const running = animate && !localPaused

  return (
    <figure aria-describedby="hero-figure-caption" className="flex w-full flex-col gap-3">
      <div className="relative aspect-[5/4] w-full overflow-hidden rounded-xl border border-border bg-surface sm:aspect-[16/11]">
        <HeroFlow
          messages={messages}
          animate={animate}
          paused={localPaused}
          reducedMotion={reducedMotion}
          onCounts={setCounts}
          onLineY={setLineY}
        />
        <FlowLabels lineY={lineY} />
      </div>

      <div className="flex min-h-[13.5rem] flex-col gap-3 sm:min-h-[11rem]">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <dl className="grid grid-cols-3 gap-x-6 gap-y-1" aria-hidden="true">
          <Counter label="Scanned" value={count(shown.scanned)} />
          <Counter label="Read by people" value={count(shown.read)} />
          <Counter label="P0 missed" value={count(shown.missed)} tone={shown.missed > 0 ? 'emergency' : undefined} />
        </dl>
        {reducedMotion ? null : (
          <button
            type="button"
            onClick={() => setLocalPaused((p) => !p)}
            aria-pressed={localPaused}
            className="inline-flex h-9 items-center gap-2 rounded-md border border-input bg-surface px-3 text-sm font-semibold text-ink transition-colors duration-(--dur-micro) hover:bg-surface-raised"
          >
            {running ? <Pause aria-hidden="true" className="size-4" /> : <Play aria-hidden="true" className="size-4" />}
            {localPaused ? 'Play' : 'Pause'}
          </button>
        )}
      </div>

      <p id="hero-figure-caption" className="text-sm leading-relaxed text-ink-dim">
        {count(messages.length)} real posts from {name}, scored by a model trained without this event, at α ={' '}
        {alphaLabel(sample.alpha)}. Height is the gate score, red marks P0 in the dataset labels, and a ringed red dot
        under the line is a P0 post the gate missed.
        <span className="sr-only">
          {' '}
          Final counts: {count(total.scanned)} posts scanned, {count(total.read)} read by people (
          {percent(total.read / Math.max(total.scanned, 1))}), {count(total.missed)} of {count(nP0)} P0 posts missed.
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
      <span className="absolute top-2.5 left-3 text-ink-dim">gate score, log scale</span>
      <span className="absolute top-2.5 right-3 text-ink">Read by people</span>
      <span className="absolute right-3 bottom-2.5 text-ink-dim">Summary</span>
      {lineY === null ? null : <ThresholdLine y={lineY} />}
    </div>
  )
}

function ThresholdLine({ y }: { y: number }) {
  return (
    <div className="threshold-line absolute inset-x-0" style={{ top: y - 1 }}>
      <div className="h-0.5 w-full bg-signal" />
      <span className="absolute -top-5 left-3 font-mono text-xs text-signal">τ</span>
    </div>
  )
}
