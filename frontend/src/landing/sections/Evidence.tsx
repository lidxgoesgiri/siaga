import { m } from 'motion/react'
import { useState } from 'react'
import type { Alpha, LoadtestResult, LoeoResult, LoeoResults } from '@/contract'
import { useMotion } from '../hooks/useMotion'
import { EASE, STAGGER } from '@/shared/motion/tokens'
import { AlphaDial } from '@/shared/components/AlphaDial'
import { CountUp } from '../components/CountUp'
import { Reveal } from '../components/Reveal'
import { NotRun, Pending, Section } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { SourceNote } from '../components/SourceNote'
import { DataTable, TableToggle } from '../components/TableToggle'
import { Underline } from '../components/Underline'
import { alphaLabel, count, fixed, percent } from '../data/format'
import { sourceTitle, type Sourced } from '../data/provenance'
import { loadBaselines, loadLoadtests, loadLoeo, type BaselinesStatus } from '../data/sources'
import { useAsyncData } from '../data/useAsyncData'
import { useElementSize } from '../hooks/useElementSize'

type Target = 'p0' | 'requests'

/** The methods in the order the chart lists them: baselines first, Siaga last. */
const ORDER = ['keyword', 'llm_only', 'threshold_0_5', 'siaga', 'siaga_llm']

/** Names for methods that may have no rows yet (rows carry their own label). */
const METHOD_NAME: Record<string, string> = { llm_only: 'LLM only', siaga_llm: 'Siaga' }

export function Evidence() {
  const loeo = useAsyncData(loadLoeo)
  const loadtests = useAsyncData(loadLoadtests)
  const baselines = useAsyncData(loadBaselines)
  return (
    <Section id="evidence" labelledBy="evidence-title">
      <div className="flex flex-col gap-12">
        <SectionHeading
          id="evidence-title"
          title="Tested on disasters the model never saw."
          lead={
            <p>
              Leave-one-event-out: for each event, the model and thresholds are trained and calibrated on the others, then
              run on it. That is the <Underline className="text-ink">honest test of a new disaster</Underline>, and the
              place where the guarantee can break. Every miss rate comes with its 95% confidence interval.
            </p>
          }
        />
        {loeo.status === 'loading' ? null : loeo.status === 'ready' && loeo.value ? (
          <LoeoPanel source={loeo.value} baselines={baselines.status === 'ready' ? baselines.value : null} />
        ) : (
          <Pending file="eval/results/loeo.json" what="Leave-one-event-out results" />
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

function LoeoPanel({
  source,
  baselines,
}: {
  source: Sourced<LoeoResults>
  baselines: Sourced<BaselinesStatus> | null
}) {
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
  const notRun = ORDER.filter((method) => baselines?.data.baselines[method]?.status === 'not_run')

  return (
    <Reveal className="flex flex-col gap-6 rounded-xl border border-border bg-surface p-4 sm:p-6">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <AlphaDial
          options={alphas.map((a) => ({ alpha: a, selectable: true, reason: null }))}
          value={alpha}
          onChange={setAlpha}
          label="Alpha for Siaga's rows"
        />
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-2 text-sm text-ink-dim">Missed posts counted</legend>
          {(
            [
              ['p0', 'All urgent (P0)'],
              ['requests', 'Requests for help'],
            ] as const
          ).map(([id, label]) => (
            <label
              key={id}
              className="inline-flex h-9 cursor-pointer items-center rounded-md border border-input px-3 text-sm font-semibold text-ink has-checked:border-ink has-checked:bg-surface-raised has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-signal"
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

      <TableToggle
        caption="Leave-one-event-out miss rate and read share per method"
        chart={<DotWhisker rows={rows} alpha={alpha} />}
        table={
          <DataTable
            caption="Leave-one-event-out miss rate and read share per method"
            head={['Method', 'Miss rate', '95% CI low', '95% CI high', 'Read by people', 'Events']}
            rows={rows.map((r) => [
              r.label,
              r.fnr === null ? '—' : percent(r.fnr),
              r.fnr_ci_low === null ? '—' : percent(r.fnr_ci_low),
              r.fnr_ci_high === null ? '—' : percent(r.fnr_ci_high),
              percent(r.read_share),
              count(r.n_events),
            ])}
          />
        }
      />
      {baselines && notRun.length > 0 ? (
        <div className="flex flex-col gap-3">
          {notRun.map((method) => {
            const status = baselines.data.baselines[method]
            return (
              <NotRun
                key={method}
                name={`${METHOD_NAME[method] ?? method} (${status?.id ?? method})`}
                reason={status?.reason}
                file={baselines.file}
              />
            )
          })}
        </div>
      ) : null}
      <p className="text-sm text-ink-dim">
        Pooled over {count(loeo.events.length)} held-out events. The lockbox event stayed sealed until the protocol
        was fixed; see the timeline below.
      </p>
      <SourceNote source={source} />
    </Reveal>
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

const ROW_H = 46
const LABEL_W = 210

/**
 * Miss rate with its 95% interval per method, on a shared axis, with α as a yellow reference
 * line. Read share sits in its own column on the right, since a method can only look safe by
 * sending everything to people. Whiskers grow once when the chart enters the screen.
 */
function DotWhisker({ rows, alpha }: { rows: LoeoResult[]; alpha: number }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>()
  const { reducedMotion } = useMotion()
  const narrow = width < 560
  const labelW = narrow ? 0 : LABEL_W
  const shareW = 72
  const plotX0 = labelW + 8
  const plotX1 = Math.max(width - shareW - 16, plotX0 + 40)
  const maxX = Math.max(alpha * 1.6, ...rows.map((r) => r.fnr_ci_high ?? r.fnr ?? 0)) * 1.08
  const x = (v: number) => plotX0 + (v / maxX) * (plotX1 - plotX0)
  const rowH = narrow ? ROW_H + 18 : ROW_H
  const height = rows.length * rowH + 34

  return (
    <div ref={ref} className="w-full">
      {width > 0 ? (
        <svg width={width} height={height} role="img" aria-label="Miss rate with 95% interval for each method, against alpha">
          <line x1={x(alpha)} x2={x(alpha)} y1={4} y2={height - 26} stroke="#FFD23F" strokeWidth={1.5} strokeDasharray="4 4" />
          <text x={x(alpha)} y={height - 10} textAnchor="middle" className="fill-signal font-mono text-[11px]">
            α {alphaLabel(alpha)}
          </text>
          <text x={plotX0} y={height - 10} className="fill-ink-dim font-mono text-[11px]">
            0%
          </text>
          <text x={plotX1} y={height - 10} textAnchor="end" className="fill-ink-dim font-mono text-[11px]">
            {percent(maxX, 0)}
          </text>
          <text x={width - 4} y={12} textAnchor="end" className="fill-ink-dim text-[11px]">
            read
          </text>
          {rows.map((r, i) => {
            const cy = i * rowH + (narrow ? 38 : 26)
            const isSiaga = r.method.startsWith('siaga')
            const color = isSiaga ? '#ECEEF1' : '#9AA3AF'
            const lo = r.fnr_ci_low
            const hi = r.fnr_ci_high
            const delay = reducedMotion ? 0 : Math.min(i, STAGGER.maxItems - 1) * (STAGGER.maxGapMs / 1000)
            return (
              <g key={`${r.method}-${r.alpha}`}>
                <text
                  x={narrow ? plotX0 : 0}
                  y={narrow ? cy - 16 : cy + 4}
                  className={isSiaga ? 'fill-ink text-[13px] font-semibold' : 'fill-ink-dim text-[13px]'}
                >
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
                ) : (
                  <text x={plotX0} y={cy + 4} className="fill-ink-dim text-[12px]">
                    no estimate
                  </text>
                )}
                <text x={width - 4} y={cy + 4} textAnchor="end" className="fill-ink font-mono text-[12px]">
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
              <p className="text-sm text-ink-dim">
                {r.description} {r.endpoint}, LLM {r.llm}, {r.duration_s} s with {r.tool.name}.
              </p>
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
                Machine: {r.machine.cpu}, {r.machine.vcpus} vCPU, {r.machine.ram_gb} GB RAM, {r.machine.os}
                {r.machine.provider ? `, ${r.machine.provider}` : ''}.
              </p>
              <SourceNote source={source} />
            </article>
          )
        })}
      </div>
    </Reveal>
  )
}
