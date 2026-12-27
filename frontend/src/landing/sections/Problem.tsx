import { useEffect, useMemo, useRef, useState } from 'react'
import type { EventStats, HeroSample } from '@/contract'
import { useMotion } from '../hooks/useMotion'
import { Section, Pending } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { SourceNote } from '../components/SourceNote'
import { DataTable, TableToggle } from '../components/TableToggle'
import { Reveal } from '../components/Reveal'
import { count, eventName, hourLabel, percent } from '../data/format'
import { sourceTitle, type Sourced } from '../data/provenance'
import { loadStats } from '../data/sources'
import { useAsyncData } from '../data/useAsyncData'
import type { HeroState } from '../data/useHeroSample'
import { LINKS } from '../links'
import { InfiniteMovingCards } from '../vendor/aceternity/infinite-moving-cards/infinite-moving-cards'
import { Backdrop } from '../backdrop/Backdrop'
import { backdropControl } from '../backdrop/control'
import { PeakChart } from './PeakChart'
import { decodeEntities } from '@/shared/lib/entities'

/** Seconds over which a whole event's P0 posts replay as rings in the background. */
const RING_REPLAY_S = 60

export function Problem({ hero }: { hero: HeroState }) {
  const stats = useAsyncData(loadStats)
  const all = stats.status === 'ready' ? stats.value : []
  const heroEvent = hero.status === 'ready' ? hero.source.data.event : undefined
  const [chosen, setChosen] = useState<string | null>(null)
  const selected = all.find((s) => s.data.event === chosen) ?? all.find((s) => s.data.event === heroEvent) ?? all[0]

  return (
    <Section
      id="problem"
      labelledBy="problem-title"
      // Clip, not hidden: hidden makes the section its own scroller, and the title follows the page scroll.
      className="isolate overflow-clip"
      backdrop={
        <>
          <Backdrop />
          {selected ? <P0Rings key={selected.data.event} stats={selected.data} /> : null}
        </>
      }
    >
      <div className="relative flex flex-col gap-12">
        <SectionHeading
          id="problem-title"
          title="In a disaster, the urgent posts arrive buried in everything else."
          lead={
            <>
              {selected ? (
                <p title={sourceTitle(selected)}>
                  In {selected.data.event_name}, {count(selected.data.n_labeled)} labeled tweets came in.{' '}
                  <span className="text-ink">{count(selected.data.n_p0)}</span> of them were urgent: someone hurt, missing, or
                  asking for help ({percent(selected.data.share_p0)}). Every red ring behind this text is one of those posts,
                  replayed at the event&apos;s own pace.
                </p>
              ) : (
                <p>Posts asking for rescue, reporting injuries or missing people are a small share of the stream.</p>
              )}
              <p className="mt-4">
                Few desks have the people to read them all. In a{' '}
                <a className="text-ink underline underline-offset-2" href={LINKS.countySurvey}>
                  survey of 397 US counties
                </a>
                , the emergency agency of a county with under 50,000 residents had 1.14 full-time employees on average.
              </p>
            </>
          }
        />
        {stats.status === 'loading' ? null : selected ? (
          <Reveal className="rounded-xl border border-border bg-surface/95 p-4 sm:p-6">
            <ChartHeader all={all} selected={selected} onChange={setChosen} />
            <TableToggle
              caption={`Labeled tweets per hour, ${selected.data.event_name}`}
              chart={<PeakChart stats={selected.data} />}
              table={<HourTable stats={selected.data} />}
            />
            <SourceNote source={selected} className="mt-3" />
          </Reveal>
        ) : (
          <Pending file="data/stats/<event>.json" what="Tweets per hour for each event" />
        )}
        {hero.status === 'ready' ? <PostStrip sample={hero.source.data} /> : null}
      </div>
    </Section>
  )
}

function ChartHeader({
  all,
  selected,
  onChange,
}: {
  all: Sourced<EventStats>[]
  selected: Sourced<EventStats>
  onChange: (event: string) => void
}) {
  return (
    <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
      <div>
        <h3 className="font-display text-2xl font-semibold">Labeled tweets per hour</h3>
        <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-dim">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="h-0.5 w-4 bg-ink" /> all labeled tweets
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="size-2.5 bg-emergency" /> urgent tweets
          </span>
        </p>
      </div>
      {all.length > 1 ? (
        <label className="flex items-center gap-2 text-sm text-ink-dim">
          Event
          <select
            name="event"
            value={selected.data.event}
            onChange={(e) => onChange(e.target.value)}
            className="h-9 rounded-md border border-input bg-surface-raised px-2 text-base text-ink sm:text-sm pointer-coarse:min-h-11 pointer-coarse:text-base"
          >
            {all.map((s) => (
              <option key={s.data.event} value={s.data.event}>
                {s.data.event_name}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <p className="text-sm text-ink">{selected.data.event_name}</p>
      )}
    </div>
  )
}

function HourTable({ stats }: { stats: EventStats }) {
  return (
    <DataTable
      caption={`Labeled and urgent tweets per hour, ${stats.event_name}`}
      head={['Hour (UTC)', 'Labeled tweets', 'Urgent tweets']}
      rows={stats.per_hour.map((v, i) => [
        hourLabel(stats.hour_labels[i]),
        count(v),
        count(stats.per_hour_p0[i] ?? 0),
      ])}
    />
  )
}

/**
 * Red rings in the section's glyph backdrop, one for each real P0 post, at the post's time in the
 * event, sped up so the whole event takes a minute. Each post has a fixed spot behind the top of
 * this section, and its ring starts only while that spot is on screen. With reduced motion there
 * are no rings.
 */
function P0Rings({ stats }: { stats: EventStats }) {
  const { animate } = useMotion()
  const area = useRef<HTMLDivElement>(null)
  // Measured on resize only. The top is a page coordinate, so scrolling does not move it.
  const box = useRef({ top: 0, width: 0, height: 0 })
  const span = useMemo(() => {
    const start = Date.parse(stats.start_at)
    const end = Date.parse(stats.end_at)
    return Number.isFinite(end - start) && end > start ? (end - start) / 1000 : Math.max(...stats.p0_t, 1)
  }, [stats])

  useEffect(() => {
    const node = area.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const { top, width, height } = node.getBoundingClientRect()
      box.current = { top: top + window.scrollY, width, height }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!animate || stats.p0_t.length === 0) return
    let clock = 0
    let next = 0
    const step = 100
    const id = window.setInterval(() => {
      clock = (clock + step / 1000) % RING_REPLAY_S
      if (clock < step / 1000) next = 0
      const eventSeconds = (clock / RING_REPLAY_S) * span
      const { top, width, height } = box.current
      while (next < stats.p0_t.length && stats.p0_t[next] <= eventSeconds) {
        const handle = backdropControl.current
        if (handle && width > 0) {
          // A stable spot for each post: the same ring appears in the same place every replay.
          const h = Math.sin((next + 1) * 12.9898) * 43758.5453
          const fx = h - Math.floor(h)
          const h2 = Math.sin((next + 1) * 78.233) * 12345.6789
          const fy = h2 - Math.floor(h2)
          // The area and the backdrop share the section's top left corner.
          const x = fx * width
          const y = fy * height
          const below = top + y - window.scrollY
          const onScreen = below > 0 && below < window.innerHeight
          if (onScreen) handle.spawn(x, y)
        }
        next += 1
      }
    }, step)
    return () => window.clearInterval(id)
  }, [animate, stats, span])

  return <div ref={area} aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[min(100%,46rem)]" />
}

function PostStrip({ sample }: { sample: HeroSample }) {
  // Every fifth post in arrival order, P0 or not: the strip shows the stream as it was.
  const picked = useMemo(
    () => [...sample.messages].sort((a, b) => a.t - b.t).filter((_, i) => i % 5 === 0).slice(0, 18),
    [sample],
  )
  if (picked.length === 0) return null
  return (
    <InfiniteMovingCards
      label={`Real posts from ${sample.event_name || eventName(sample.event)}`}
      seconds={110}
      items={picked.map((m) => ({
        key: m.id,
        content: (
          <figure className="flex h-full flex-col justify-between gap-3">
            <blockquote className="line-clamp-3 text-sm text-ink">{decodeEntities(m.text)}</blockquote>
            <figcaption className="flex items-center gap-2 text-xs text-ink-dim">
              {m.is_p0 ? (
                <span className="inline-flex items-center gap-1.5 text-emergency">
                  <span aria-hidden="true" className="size-2 rounded-full bg-emergency" />
                  urgent
                </span>
              ) : null}
              <span>{m.label.replace(/_/g, ' ')}</span>
            </figcaption>
          </figure>
        ),
      }))}
    />
  )
}
