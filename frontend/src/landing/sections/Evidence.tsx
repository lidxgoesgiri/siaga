import { m } from 'motion/react'
import { useId, useState } from 'react'
import type { Alpha, LoadtestResult, LoeoResult, LoeoResults } from '@/contract'
import { useMotion } from '../hooks/useMotion'
import { cn } from '@/shared/lib/utils'
import { EASE, STAGGER } from '@/shared/motion/tokens'
import { AlphaDial } from '@/shared/components/AlphaDial'
import { CountUp } from '../components/CountUp'
import { Reveal } from '../components/Reveal'
import { Pending, Section } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { SourceNote } from '../components/SourceNote'
import { DataTable, TableToggle } from '../components/TableToggle'
import { alphaLabel, count, eventName, fixed, percent } from '../data/format'
import { sourceTitle, type Sourced } from '../data/provenance'
import { loadLlmSample, loadLoadtests, loadLoeo, loadQueueOrder } from '../data/sources'
import { useAsyncData } from '../data/useAsyncData'
import { useElementSize } from '../hooks/useElementSize'

type Target = 'p0' | 'requests'
type LlmSource = NonNullable<Awaited<ReturnType<typeof loadLlmSample>>>
type QueueOrder = Awaited<ReturnType<typeof loadQueueOrder>>
/** What the chart and its table show of a method. */
type Row = Pick<LoeoResult, 'method' | 'label' | 'alpha' | 'fnr' | 'fnr_ci_low' | 'fnr_ci_high' | 'read_share'>

/** The methods in the order the chart lists them: baselines first, Siaga last. */
const ORDER = ['keyword', 'llm_only', 'threshold_0_5', 'siaga', 'siaga_llm']

export function Evidence() {
  const loeo = useAsyncData(loadLoeo)
  const loadtests = useAsyncData(loadLoadtests)
  const llm = useAsyncData(loadLlmSample)
  const order = useAsyncData(loadQueueOrder)
  return (
    <Section id="evidence" labelledBy="evidence-title">
      <div className="flex flex-col gap-12">
        <SectionHeading
          id="evidence-title"
          title="Tested on disasters the model never saw."
          lead={
            <p>
              Leave-one-event-out: for each event, the model and thresholds are trained and calibrated on the others, then
              run on it. That is the <strong className="font-medium text-ink">honest test of a new disaster</strong>, and the
              place where the guarantee can break. Every miss rate comes with its 95% confidence interval.
            </p>
          }
        />
        {loeo.status === 'loading' ? null : loeo.status === 'ready' && loeo.value ? (
          <LoeoPanel source={loeo.value} llm={llm.status === 'ready' ? llm.value : null} />
        ) : (
          <Pending file="eval/results/loeo.json" what="Leave-one-event-out results" />
        )}
        {order.status === 'loading' ? null : order.status === 'ready' ? (
          <OrderPanel source={order.value} />
        ) : (
          <Pending file="eval/results/queue_order.json" what="What a dispatcher meets first" />
        )}
        {loadtests.status === 'ready' && loadtests.value.length > 0 ? (
          <LoadPanel sources={loadtests.value} />
        ) : loadtests.status === 'loading' ? null : (
          <Pending file="loadtest/results/*.json" what="Load test results" />
        )}
      </div>
    </Section>
  )
}

function LoeoPanel({ source, llm }: { source: Sourced<LoeoResults>; llm: LlmSource | null }) {
  const loeo = source.data
  const [target, setTarget] = useState<Target>('p0')
  // The dial's stops are the contract's alphas; the results file types its list as numbers.
  const alphas = loeo.alphas.filter((a): a is Alpha => a === 0.02 || a === 0.05 || a === 0.1)
  const [alpha, setAlpha] = useState<Alpha>(alphas.includes(0.05) ? 0.05 : alphas[0])
  const rows = ORDER.map((method) =>
    loeo.results.find((r) => r.method === method && r.target === target && (r.alpha === null || r.alpha === alpha)),
  ).filter((r): r is LoeoResult => r !== undefined)
  const siaga = rows.find((r) => r.method === 'siaga')
  const title = sourceTitle(source)

  return (
    <Reveal className="flex flex-col gap-6 rounded-xl border border-border bg-surface p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <AlphaDial
          options={alphas.map((a) => ({ alpha: a, selectable: true, reason: null }))}
          value={alpha}
          onChange={setAlpha}
          className="min-w-[min(16rem,100%)]"
        />
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-2 text-sm text-ink-dim">Missed posts counted</legend>
          {(
            [
              ['p0', 'All urgent posts'],
              ['requests', 'Requests for help'],
            ] as const
          ).map(([id, label]) => (
            <label
              key={id}
              className="inline-flex h-9 cursor-pointer items-center rounded-md border border-input px-3 text-sm font-semibold text-ink pointer-coarse:min-h-11 has-checked:border-ink has-checked:bg-surface-raised has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-signal"
            >
              <input
                type="radio"
                name="evidence-target"
                checked={target === id}
                onChange={() => setTarget(id)}
                className="sr-only"
              />
              {label}
            </label>
          ))}
        </fieldset>
      </div>

      {siaga ? (
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4" title={title}>
          <Headline label={`Siaga miss rate at α = ${alphaLabel(alpha)}`}>
            <CountUp value={siaga.fnr ?? 0} format={(v) => percent(v)} />
          </Headline>
          <Headline label="95% interval">
            {siaga.fnr_ci_low === null || siaga.fnr_ci_high === null
              ? '—'
              : `${percent(siaga.fnr_ci_low)}–${percent(siaga.fnr_ci_high)}`}
          </Headline>
          <Headline label="Events under α" tone="verify">
            {siaga.violations === null ? '—' : (
              <>
                <CountUp value={siaga.n_events - siaga.violations} format={count} />
                <span className="text-ink-dim"> of {count(siaga.n_events)}</span>
              </>
            )}
          </Headline>
          <Headline label="Posts read by people">
            <CountUp value={siaga.read_share} format={(v) => percent(v)} />
          </Headline>
        </dl>
      ) : null}

      <MissRates
        caption="Leave-one-event-out miss rate and read share per method"
        label="Miss rate with its 95% interval, against α, and the share of posts read by people, for each method"
        rows={rows}
        alpha={alpha}
        last={['Events', (r) => count(r.n_events)]}
      />
      <p className="text-sm text-ink-dim">
        Pooled over {count(loeo.events.length)} held-out events. The lockbox event stayed sealed until the protocol
        was fixed; see the timeline below.
      </p>
      <SourceNote source={source} />
      {llm ? <LlmSample llm={llm} alpha={alpha} target={target} /> : null}
    </Reveal>
  )
}

/** The LLM on its own and behind the gate, beside the gate alone, on the one sample all three were run on. */
function LlmSample({ llm: { llmOnly, promotion }, alpha, target }: { llm: LlmSource; alpha: Alpha; target: Target }) {
  const { model, provider, results, sample } = promotion.data
  const at = results.find((r) => r.alpha === alpha)
  if (!at) return null
  const { gate, gate_and_llm, n_positive } = at[target]
  const size = count(sample.size)
  const rows = [
    { method: 'llm_only', label: 'LLM only (B2)', alpha: null, asked: sample.size, ...llmOnly.data.summary[target] },
    { method: 'siaga', label: 'Siaga, calibrated (B4)', alpha, asked: 0, ...gate, read_share: at.read_share.gate },
    { method: 'siaga_llm', label: 'Siaga with the LLM', alpha, asked: at.doubt_band, ...gate_and_llm, read_share: at.read_share.gate_and_llm },
  ]
  return (
    <div className="flex flex-col gap-3 border-t border-border pt-6" title={`${sourceTitle(llmOnly)}. ${sourceTitle(promotion)}`}>
      <h3 className="font-display text-2xl leading-tight font-semibold">Siaga and an LLM on the same {size} posts</h3>
      <p className="max-w-prose text-sm text-ink-dim">
        {count(n_positive)} of the posts are {target === 'p0' ? 'urgent' : 'requests for help'}, so the intervals are wide. On its
        own, the LLM is asked about every post. Behind the gate, it is asked about the {count(at.doubt_band)} just under the line.
        The model is {model}, hosted by <span className="capitalize">{provider}</span>.
      </p>
      <MissRates
        caption="Miss rate and read share on the LLM's sample, per method"
        label="The LLM's sample: miss rate with its 95% interval, against α, and the share of posts read by people, for each method"
        rows={rows}
        alpha={alpha}
        last={['Posts sent to the LLM', (r) => count(r.asked)]}
      />
    </div>
  )
}

/** Miss rate and read share of each method: the chart, and the same numbers as a table with one column more. */
function MissRates<R extends Row>({
  caption,
  label,
  rows,
  alpha,
  last: [lastHead, lastCell],
}: {
  caption: string
  label: string
  rows: R[]
  alpha: number
  last: [head: string, cell: (row: R) => string]
}) {
  return (
    <TableToggle
      caption={caption}
      chart={<DotWhisker rows={rows} alpha={alpha} label={label} />}
      table={
        <DataTable
          caption={caption}
          head={['Method', 'Miss rate', '95% CI low', '95% CI high', 'Read by people', lastHead]}
          rows={rows.map((r) => [
            r.label,
            r.fnr === null ? '—' : percent(r.fnr),
            r.fnr_ci_low === null ? '—' : percent(r.fnr_ci_low),
            r.fnr_ci_high === null ? '—' : percent(r.fnr_ci_high),
            percent(r.read_share),
            lastCell(r),
          ])}
        />
      }
    />
  )
}

function Headline({ label, children, tone }: { label: string; children: React.ReactNode; tone?: 'verify' }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-xs text-ink-dim">{label}</dt>
      <dd className={`font-mono text-2xl font-medium tabular-nums ${tone === 'verify' ? 'text-verify' : 'text-ink'}`}>
        {children}
      </dd>
    </div>
  )
}

const LABEL_W = 220
/** Room for "31.8%" after the widest interval. */
const VALUE_W = 48

/**
 * Miss rate with its 95% interval per method, on a shared axis, with α as a dashed reference
 * line and each rate printed beside its interval. Read share sits in its own column on the right,
 * since a method can only look safe by sending everything to people. Whiskers grow once when the
 * chart enters the screen.
 */
function DotWhisker({ rows, alpha, label }: { rows: Row[]; alpha: number; label: string }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>()
  const { reducedMotion } = useMotion()
  // On a phone each label sits on its own line above the interval.
  const narrow = width < 560
  const plotX0 = narrow ? 0 : LABEL_W
  const plotX1 = Math.max(width - (narrow ? 40 : 104) - VALUE_W, plotX0 + 40)
  const maxX = Math.max(alpha * 1.6, ...rows.map((r) => r.fnr_ci_high ?? r.fnr ?? 0)) * 1.08
  const x = (v: number) => plotX0 + (v / maxX) * (plotX1 - plotX0)
  const rowH = narrow ? 64 : 46
  const top = narrow ? 62 : 42
  const bottom = top + (rows.length - 1) * rowH + 24
  const height = bottom + 22

  return (
    <div ref={ref} className="w-full">
      {width > 0 ? (
        <svg
          width={width}
          height={height}
          role="img"
          aria-label={label}
        >
          <line x1={x(alpha)} x2={x(alpha)} y1={20} y2={bottom} stroke="var(--ink)" strokeWidth={1.5} strokeDasharray="4 4" />
          <text x={Math.max(x(alpha), plotX0 + 16)} y={13} textAnchor="middle" className="fill-ink font-mono text-xs">
            α {alphaLabel(alpha)}
          </text>
          <text x={width} y={13} textAnchor="end" className="fill-ink-dim text-xs">
            Read by people
          </text>
          <text x={plotX0} y={height - 4} className="fill-ink-dim font-mono text-xs">
            0%
          </text>
          <text x={(plotX0 + plotX1) / 2} y={height - 4} textAnchor="middle" className="fill-ink-dim text-xs">
            Miss rate
          </text>
          <text x={plotX1} y={height - 4} textAnchor="end" className="fill-ink-dim font-mono text-xs">
            {percent(maxX, 0)}
          </text>
          {rows.map((r, i) => {
            const cy = top + i * rowH
            const isSiaga = r.method.startsWith('siaga')
            const color = isSiaga ? 'var(--ink)' : 'var(--ink-dim)'
            const lo = r.fnr_ci_low
            const hi = r.fnr_ci_high
            const delay = reducedMotion ? 0 : Math.min(i, STAGGER.maxItems - 1) * (STAGGER.maxGapMs / 1000)
            return (
              <g key={`${r.method}-${r.alpha}`}>
                <text x={0} y={narrow ? cy - 18 : cy + 5} className={cn(OUTLINED, 'text-sm', isSiaga ? 'fill-ink font-semibold' : 'fill-ink-dim')} strokeWidth={6}>
                  {r.label}
                </text>
                {lo !== null && hi !== null ? (
                  <m.line
                    x1={x(lo)}
                    x2={x(hi)}
                    y1={cy}
                    y2={cy}
                    stroke={color}
                    strokeWidth={2}
                    initial={reducedMotion ? false : { scaleX: 0, opacity: 0 }}
                    whileInView={{ scaleX: 1, opacity: 1 }}
                    viewport={{ once: true }}
                    transition={{ duration: 0.6, ease: EASE.out, delay }}
                    style={{ transformOrigin: `${x(r.fnr ?? lo)}px ${cy}px` }}
                  />
                ) : null}
                {r.fnr !== null ? (
                  <>
                    <m.circle
                      cx={x(r.fnr)}
                      cy={cy}
                      r={isSiaga ? 5.5 : 4.5}
                      fill={color}
                      initial={reducedMotion ? false : { opacity: 0 }}
                      whileInView={{ opacity: 1 }}
                      viewport={{ once: true }}
                      transition={{ duration: 0.3, delay }}
                    />
                    <text
                      x={Math.max(x(hi ?? r.fnr), x(r.fnr) + 5) + 8}
                      y={cy + 4}
                      className={cn(OUTLINED, 'font-mono text-xs', isSiaga ? 'fill-ink' : 'fill-ink-dim')}
                      // Closes the gap around the decimal point too, where the α line made 1.8% read 1:8%.
                      strokeWidth={12}
                    >
                      {percent(r.fnr)}
                    </text>
                  </>
                ) : (
                  <text x={plotX0} y={cy + 4} className={cn(OUTLINED, 'fill-ink-dim text-xs')} strokeWidth={6}>
                    no estimate
                  </text>
                )}
                <text x={width} y={cy + 4} textAnchor="end" className="fill-ink font-mono text-xs">
                  {percent(r.read_share, 0)}
                </text>
              </g>
            )
          })}
        </svg>
      ) : null}
    </div>
  )
}

/** An outline in the panel's color, which keeps the dashed α line out of the letters. */
const OUTLINED = 'stroke-surface [paint-order:stroke] [stroke-linejoin:round]'

const ORDERS = [
  ['requests_first', 'Requests for help first'],
  ['most_likely_urgent_first', 'By the urgency score alone'],
  ['oldest_first', 'Oldest first'],
] as const

/** What the first cards are, in the order of the queue and in the order of arrival. */
/** At ten seconds a post, an assumption the text names. */
const hoursOfReading = (posts: number) => fixed((posts * 10) / 3600, 1)

function OrderPanel({ source }: { source: QueueOrder }) {
  const { alpha, events, per_event, summary } = source.data
  const { first: urgent, first_requests: requests } = summary
  const { median, highest, n_events } = summary.read_for_90
  const weakest = per_event.find((e) => e.event === urgent.requests_first['20'].lowest_event)
  // It takes a little more reading than the median event, so its hours do not flatter the queue.
  const maria = per_event.find((e) => e.event === 'hurricane_maria_2017')
  const caption = 'Shares among the first cards of the queue'
  return (
    <Reveal className="flex flex-col gap-4">
      <h3 className="font-display text-3xl font-semibold">What a dispatcher meets first</h3>
      <div className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 sm:p-6" title={sourceTitle(source)}>
        <dl className="flex flex-wrap gap-x-12 gap-y-4">
          <Headline label="Read to meet 90% of the urgent posts">
            <CountUp value={median} format={(v) => percent(v)} />
          </Headline>
          <Headline label="The same in order of arrival">
            <CountUp value={summary.arrival_for_90.median} format={(v) => percent(v)} />
          </Headline>
        </dl>
        {maria?.read_for_90 ? (
          <p className="max-w-prose text-ink">
            In Hurricane Maria, with {count(maria.n_messages)} posts, that is{' '}
            {hoursOfReading(maria.read_for_90 * maria.n_messages)} hours of reading instead of{' '}
            {hoursOfReading(maria.arrival_for_90 * maria.n_messages)}, if a post takes ten seconds.
          </p>
        ) : null}
        <p className="max-w-prose text-sm text-ink-dim">
          Shares of all posts, in the median event. The most it took from the top was {percent(highest)}, where the whole
          queue is {percent(summary.queue_share)}. In {events.length - n_events} of the {events.length} events the queue
          itself holds fewer than 90% of the urgent posts.
        </p>
        <TableToggle
          caption={caption}
          chart={
            <div className="flex flex-col gap-6">
              {([['Requests for help', requests], ['Urgent', urgent]] as const).map(([name, shares]) => (
                <FirstCards
                  key={name}
                  title={`${name} among the first 20 cards`}
                  rows={[ORDERS[0], ORDERS[2]].map(([key, label]) => [label, shares[key]['20'].mean])}
                />
              ))}
            </div>
          }
          table={
            <DataTable
              caption={caption}
              head={['Order', 'Requests in the first 20', 'Urgent in the first 20', 'Requests in the first 100', 'Urgent in the first 100']}
              rows={ORDERS.map(([key, label]) => [
                label,
                ...(['20', '100'] as const).flatMap((n) => [percent(requests[key][n].mean), percent(urgent[key][n].mean)]),
              ])}
            />
          }
        />
        <p className="max-w-prose text-sm text-ink-dim">
          By the urgency score alone, {percent(urgent.most_likely_urgent_first['20'].mean)} of the first 20 cards would be
          urgent, but only {percent(requests.most_likely_urgent_first['20'].mean)} requests for help: the other urgent
          ones tell of people hurt, dead or missing.
        </p>
        <p className="max-w-prose text-sm text-ink-dim">
          Averages over {events.length} events the model had not seen, at α = {alphaLabel(alpha)}, measured after the
          pre-registered runs. The order was chosen on these same events.
          {weakest
            ? ` It helps least in ${eventName(weakest.event)}: ${percent(weakest.first.requests_first['20'])} of its first 20 cards are urgent, and ${count(weakest.n_urgent)} of its ${count(weakest.n_messages)} posts in all.`
            : null}
        </p>
        <SourceNote source={source} />
      </div>
    </Reveal>
  )
}

/** Shares of a whole as bars: ink for the order Siaga uses, dim for the one it is compared with. */
function FirstCards({ title, rows }: { title: string; rows: [label: string, share: number][] }) {
  const id = useId()
  const { reducedMotion } = useMotion()
  return (
    <div role="group" aria-labelledby={id}>
      <p id={id} className="text-sm font-semibold text-ink">
        {title}
      </p>
      <dl className="mt-2 flex flex-col gap-2 text-sm">
        {rows.map(([label, share], i) => (
          <div key={label} className={cn('grid gap-x-3 sm:grid-cols-[11rem_minmax(0,1fr)]', i === 0 ? 'text-ink' : 'text-ink-dim')}>
            <dt>{label}</dt>
            <dd className="grid grid-cols-[minmax(0,1fr)_3.5rem] items-center gap-3 font-mono tabular-nums">
              <span aria-hidden="true" className="h-3 rounded-r-sm bg-border/60">
                <m.span
                  className="block h-full origin-left rounded-r-sm bg-current"
                  style={{ width: `${share * 100}%` }}
                  initial={reducedMotion ? false : { scaleX: 0 }}
                  whileInView={{ scaleX: 1 }}
                  viewport={{ once: true }}
                  transition={{ duration: 0.6, ease: EASE.out }}
                />
              </span>
              <span className="text-right">{percent(share)}</span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function LoadPanel({ sources }: { sources: Sourced<LoadtestResult>[] }) {
  const shown = sources.slice(0, 3)
  return (
    <Reveal className="flex flex-col gap-4">
      <h3 className="font-display text-3xl font-semibold">Under load</h3>
      <div className="grid gap-4 md:grid-cols-3">
        {shown.map((source) => {
          const r = source.data
          const title = sourceTitle(source)
          return (
            <article key={source.file} className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-5" title={title}>
              <p className="text-sm text-ink-dim">{r.description}</p>
              <dl className="grid grid-cols-2 gap-4">
                <div>
                  <dt className="text-xs text-ink-dim">Throughput</dt>
                  <dd className="font-mono text-2xl font-medium tabular-nums">
                    <CountUp value={r.rps} format={(v) => fixed(v, 1)} />
                    <span className="ml-1 text-sm text-ink-dim">req/s</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-dim">p95 latency</dt>
                  <dd className="font-mono text-2xl font-medium tabular-nums">
                    <CountUp value={r.p95_ms} format={(v) => fixed(v, 1)} />
                    <span className="ml-1 text-sm text-ink-dim">ms</span>
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-dim">Requests, errors</dt>
                  <dd className="font-mono text-sm tabular-nums">
                    {count(r.n_requests)}, {count(r.n_errors)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-ink-dim">Lost decisions</dt>
                  <dd className="font-mono text-sm tabular-nums">{r.lost === null ? 'not measured' : count(r.lost)}</dd>
                </div>
              </dl>
              <p className="text-xs text-ink-dim">
                Test server: {r.machine.vcpus} vCPU, {Math.round(r.machine.ram_gb)} GB RAM
              </p>
              <SourceNote source={source} />
            </article>
          )
        })}
      </div>
    </Reveal>
  )
}
