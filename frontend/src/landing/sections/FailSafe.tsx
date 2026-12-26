import { Cpu, Lock, Unplug } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { LoeoResult, LoeoResults } from '@/contract'
import { cn } from '@/shared/lib/utils'
import { Pending, Section } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { SourceNote } from '../components/SourceNote'
import { alphaLabel, count, percent } from '../data/format'
import { sourceTitle, type Sourced } from '../data/provenance'
import { loadLoeo, loadPromotion, type Promotion } from '../data/sources'
import { useAsyncData } from '../data/useAsyncData'
import { CONSOLE_HREF } from '../links'

/** What the LLM reads out of a post, under the names the console's cards use. */
const FIELDS = [
  { name: 'Needs', value: 'rescue, medical, food, water, shelter and more' },
  { name: 'Location', value: 'the place the post names' },
  { name: 'People', value: 'how many the post mentions' },
]

/** Siaga's gate on its own, which is what runs while the LLM is down. */
function gateAlone(loeo: LoeoResults): LoeoResult | undefined {
  const rows = loeo.results.filter((r) => r.method === 'siaga' && r.target === 'p0')
  return rows.find((r) => r.alpha === 0.05) ?? rows[0]
}

export function FailSafe() {
  const loeo = useAsyncData(loadLoeo)
  const promotion = useAsyncData(loadPromotion)
  const source = loeo.status === 'ready' ? loeo.value : null
  const gate = source ? gateAlone(source.data) : undefined

  return (
    <Section id="fail-safe" labelledBy="fail-safe-title">
      <SectionHeading
        id="fail-safe-title"
        title="LLM down? The guarantee still holds."
        lead="The LLM pulls needs, places and head counts out of the requests for help, and writes the agent's drafts. It can move a post up into the queue, never down, so the classifier gate keeps its bound when the LLM is slow, wrong or off. Rules then write the drafts from the urgent posts."
      />
      <div className="mt-12 flex flex-col gap-4">
        {loeo.status === 'loading' ? null : source && gate ? (
          <Walkthrough source={source} gate={gate} />
        ) : (
          <Pending file="eval/results/loeo.json" what="The gate's results without the LLM" />
        )}
        {promotion.status === 'ready' && promotion.value ? <MovedUp source={promotion.value} /> : null}
      </div>
    </Section>
  )
}

function Walkthrough({ source, gate }: { source: Sourced<LoeoResults>; gate: LoeoResult }) {
  const [turns, setTurns] = useState(0)
  const llmOn = turns % 2 === 0
  const title = sourceTitle(source)
  const StateIcon = llmOn ? Cpu : Unplug
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <label className="inline-flex min-h-9 cursor-pointer items-center gap-3 font-semibold text-ink pointer-coarse:min-h-11">
          <button
            type="button"
            role="switch"
            aria-checked={llmOn}
            onClick={() => setTurns(turns + 1)}
            className={cn(
              'relative h-6 w-11 rounded-full border border-input transition-colors duration-(--dur-micro)',
              llmOn ? 'bg-surface-raised' : 'bg-canvas',
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                'absolute top-0.5 left-0.5 size-4 rounded-full bg-ink transition-transform duration-(--dur-ui) ease-out',
                llmOn ? 'translate-x-5' : 'translate-x-0',
              )}
            />
          </button>
          LLM extraction
        </label>
        <p role="status" className="inline-flex items-center gap-1.5 text-ink-dim">
          <StateIcon aria-hidden="true" className="size-4" />
          {llmOn ? 'LLM on' : 'LLM down, breaker open'}
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="What the LLM adds" className={llmOn ? undefined : 'border-dashed'}>
          <dl className="flex flex-col gap-3 text-sm">
            {FIELDS.map(({ name, value }) => (
              <Field key={name} name={name} turns={turns} value={value} off="not extracted" />
            ))}
            <Field name="Queue" turns={turns} value="can move a post up, never down" off="moves nothing" />
            <Field name="Drafts" turns={turns} value="the agent writes them, code checks them" off="rules write them" />
          </dl>
        </Card>

        <Card title="What the gate decides" icon={<Lock aria-hidden="true" className="size-4 text-ink-dim" />}>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-5" title={title}>
            <Stat label="Limit on missed urgent posts" value={alphaLabel(gate.alpha ?? 0)} note="α" />
            <Stat label="Threshold" value="τ" note="set before the first post" />
            <Stat
              label="Urgent posts missed"
              value={gate.fnr === null ? '—' : percent(gate.fnr)}
              note={
                gate.fnr_ci_low === null || gate.fnr_ci_high === null
                  ? undefined
                  : `95% interval ${percent(gate.fnr_ci_low)}–${percent(gate.fnr_ci_high)}`
              }
            />
            <Stat label="Read by people" value={percent(gate.read_share)} note={`of ${count(gate.n_messages)} posts`} />
          </dl>
          <p className="text-sm text-ink-dim">
            The gate never asks the LLM, so the switch changes nothing here. Measured with the LLM off, on{' '}
            {count(gate.n_events)} events the model had not seen.
          </p>
          <SourceNote source={source} />
        </Card>
      </div>

      <Link
        to={CONSOLE_HREF}
        viewTransition
        className="inline-flex min-h-9 w-fit items-center text-sm text-ink underline underline-offset-2 pointer-coarse:min-h-11"
      >
        Press “Simulate LLM down” in the live console
      </Link>
    </>
  )
}

/** What asking the LLM about the posts just under the line changed, at each limit. */
function MovedUp({ source }: { source: Sourced<Promotion> }) {
  const { results, sample } = source.data
  const counts = results.map(
    (r) =>
      `${r.promoted} of ${r.doubt_band} at α = ${alphaLabel(r.alpha)}` +
      (r.promoted > 0 ? ` (${r.p0.promoted_positive} urgent)` : ''),
  )
  return (
    <p className="max-w-prose text-sm text-ink-dim" title={sourceTitle(source)}>
      Posts just under the line that the LLM moved up, in a sample of {count(sample.size)}: {counts.join(', ')}.
    </p>
  )
}

function Card({ title, icon, className, children }: { title: string; icon?: ReactNode; className?: string; children: ReactNode }) {
  const id = useId()
  return (
    <div
      role="group"
      aria-labelledby={id}
      className={cn('flex flex-col gap-5 rounded-xl border border-border bg-surface p-5', className)}
    >
      <h3 id={id} className="flex items-center gap-2 font-display text-2xl leading-tight font-semibold text-ink">
        {title}
        {icon}
      </h3>
      {children}
    </div>
  )
}

/** What a field holds after the switch has turned `turns` times, starting with the LLM on. */
function Field({ name, turns, value, off }: { name: string; turns: number; value: string; off: string }) {
  const on = turns % 2 === 0
  return (
    <div className="grid grid-cols-[6rem_minmax(0,1fr)] gap-3">
      <dt className="text-ink-dim">{name}</dt>
      {/* A new element for each turn, so its text fades in, but not when the section is first drawn. */}
      <dd
        key={turns}
        className={cn(
          turns > 0 && 'transition-opacity duration-(--dur-ui) starting:opacity-0',
          on ? 'text-ink' : 'text-ink-dim',
        )}
      >
        {on ? value : off}
      </dd>
    </div>
  )
}

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs text-ink-dim">{label}</dt>
      <dd className="font-mono text-3xl font-medium text-ink tabular-nums">{value}</dd>
      {note ? <dd className="text-xs text-ink-dim">{note}</dd> : null}
    </div>
  )
}
