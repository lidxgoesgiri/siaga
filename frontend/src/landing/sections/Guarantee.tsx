import { m } from 'motion/react'
import { useId, useMemo, useState } from 'react'
import type { Calibration, CalibrationEntry, ScoreHistogram, ScoreName } from '@/contract'
import { useMotion } from '../hooks/useMotion'
import { DURATION_MS, EASE } from '@/shared/motion/tokens'
import { AlphaDial, type AlphaDialOption } from '@/shared/components/AlphaDial'
import { CountUp } from '../components/CountUp'
import { Reveal } from '../components/Reveal'
import { Pending, Section } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { SourceNote } from '../components/SourceNote'
import { TermHint } from '../components/TermHint'
import { DataTable, TableToggle } from '../components/TableToggle'
import { alphaLabel, count, percent, score } from '../data/format'
import { pickCalibration, sourceTitle, type Sourced } from '../data/provenance'
import { loadCalibrations } from '../data/sources'
import { TERMS } from '../data/terms'
import { useAsyncData } from '../data/useAsyncData'
import type { HeroState } from '../data/useHeroSample'
import { useElementSize } from '../hooks/useElementSize'

const SCORES: { id: ScoreName; label: string; guards: string }[] = [
  { id: 's0', label: 'Any urgent post (s₀)', guards: 'urgent posts' },
  { id: 's1', label: 'Requests for help (s₁)', guards: 'requests for help' },
]

export function Guarantee({ hero }: { hero: HeroState }) {
  const calibrations = useAsyncData(loadCalibrations)
  // The model is only known once the hero sample is in, which can be after the calibrations.
  const loading = calibrations.status === 'loading' || hero.status === 'loading'
  const modelId = hero.status === 'ready' ? hero.source.data.model_id : undefined
  const source = calibrations.status === 'ready' ? pickCalibration(calibrations.value, modelId) : null
  return (
    <Section id="guarantee" labelledBy="guarantee-title">
      <div className="flex flex-col gap-12">
        <SectionHeading
          id="guarantee-title"
          title="Pick how many urgent posts you can afford to miss."
          lead={
            <p className="relative">
              The threshold <TermHint term="τ" definition={TERMS.tau} /> is the largest score cut whose upper bound on
              missed urgent posts stays under <TermHint term="α" definition={TERMS.alpha} />, with 95% confidence, computed
              on calibration posts the model never trained on. Every post above it is read by a person. The bound holds{' '}
              <strong className="font-medium text-ink">while new posts resemble the calibration data</strong>; the audit
              sample checks that live.
            </p>
          }
        />
        {loading ? null : source ? (
          <GuaranteeExplorer source={source} />
        ) : (
          <Pending file="data/calibration/<model>.json" what="The calibration thresholds and score histograms" />
        )}
      </div>
    </Section>
  )
}

function GuaranteeExplorer({ source }: { source: Sourced<Calibration> }) {
  const cal = source.data
  const [scoreName, setScoreName] = useState<ScoreName>('s0')
  const entries = cal.entries.filter((e) => e.score === scoreName)
  const options: AlphaDialOption[] = cal.alphas.map((alpha) => {
    const entry = entries.find((e) => e.alpha === alpha)
    return {
      alpha,
      selectable: entry?.certifiable ?? false,
      reason: entry?.reason ?? (entry ? null : 'no calibration entry'),
    }
  })
  const preferred = options.find((o) => o.alpha === 0.05 && o.selectable) ?? options.find((o) => o.selectable)
  const [alpha, setAlpha] = useState<number | null>(null)
  const chosenAlpha = options.find((o) => o.alpha === alpha && o.selectable)?.alpha ?? preferred?.alpha ?? null
  const entry = entries.find((e) => e.alpha === chosenAlpha)
  const meta = SCORES.find((s) => s.id === scoreName) ?? SCORES[0]

  return (
    <Reveal className="grid gap-8 rounded-xl border border-border bg-surface p-4 sm:p-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:gap-10">
      <div className="flex min-w-0 flex-col gap-4">
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-2 text-sm text-ink-dim">Which guarantee</legend>
          {SCORES.map((s) => (
            <label
              key={s.id}
              className="relative inline-flex h-9 cursor-pointer items-center rounded-md border border-input px-3 text-sm font-semibold text-ink pointer-coarse:min-h-11 has-checked:border-ink has-checked:bg-surface-raised has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-signal"
            >
              <input
                type="radio"
                name="guarantee-score"
                value={s.id}
                checked={scoreName === s.id}
                onChange={() => setScoreName(s.id)}
                className="sr-only"
              />
              {s.label}
            </label>
          ))}
        </fieldset>
        <TableToggle
          caption={`Calibration score histogram for ${meta.label}`}
          chart={<Butterfly histogram={cal.histograms[scoreName]} tau={entry?.tau ?? null} guards={meta.guards} />}
          table={<HistogramTable histogram={cal.histograms[scoreName]} guards={meta.guards} />}
        />
      </div>

      <div className="flex flex-col gap-6">
        {chosenAlpha === null ? (
          <p className="text-sm text-ink-dim">No alpha in this file can be certified for {meta.guards}.</p>
        ) : (
          <AlphaDial options={options} value={chosenAlpha} onChange={setAlpha} />
        )}
        {entry ? <EntryNumbers entry={entry} guards={meta.guards} source={source} /> : null}
        <SourceNote source={source} />
      </div>
    </Reveal>
  )
}

function EntryNumbers({ entry, guards, source }: { entry: CalibrationEntry; guards: string; source: Sourced<Calibration> }) {
  const title = sourceTitle(source)
  const { tau, ucb, k, read_share: readShare } = entry
  const underAlpha = ucb !== null && ucb <= entry.alpha
  return (
    <div className="flex flex-col gap-4">
    <dl className="grid grid-cols-2 gap-x-6 gap-y-5">
      <Stat label="Threshold τ" title={title}>
        {tau === null ? '—' : <CountUp value={tau} format={score} />}
      </Stat>
      <Stat label="Read by people" title={title}>
        {readShare === null ? '—' : <CountUp value={readShare} format={(v) => percent(v)} />}
      </Stat>
      <Stat label={`Upper bound on missed ${guards}`} title={title} tone={underAlpha ? 'verify' : 'emergency'}>
        {ucb === null ? '—' : <CountUp value={ucb} format={(v) => percent(v)} />}
        <span className="ml-2 text-sm text-ink-dim">
          {underAlpha ? '≤' : '>'} α = {alphaLabel(entry.alpha)}
        </span>
      </Stat>
      <Stat label="Missed in calibration (k of n)" title={title}>
        {k === null ? '—' : <CountUp value={k} format={count} />} <span className="text-ink-dim">of</span>{' '}
        <CountUp value={entry.n} format={count} />
      </Stat>

    </dl>
      <p className="text-xs leading-relaxed text-ink-dim">
        Clopper–Pearson upper bound at δ = {entry.delta} for this guarantee. The two guarantees split the overall 5%,
        so both hold together with 95% confidence.
      </p>
    </div>
  )
}

function Stat({
  label,
  children,
  title,
  tone,
}: {
  label: string
  children: React.ReactNode
  title: string
  tone?: 'verify' | 'emergency'
}) {
  return (
    <div className="flex flex-col gap-1" title={title}>
      <dt className="text-xs text-ink-dim">{label}</dt>
      <dd
        className={`font-mono text-2xl font-medium tabular-nums ${tone === 'verify' ? 'text-verify' : tone === 'emergency' ? 'text-emergency' : 'text-ink'}`}
      >
        {children}
      </dd>
    </div>
  )
}

const H = 340
const PAD = { top: 12, bottom: 28, mid: 46 }

/** Square-root scale so the low scores, where the thresholds sit, get room. */
function yOf(s: number) {
  return PAD.top + (1 - Math.sqrt(Math.min(Math.max(s, 0), 1))) * (H - PAD.top - PAD.bottom)
}

/**
 * Butterfly histogram of calibration scores: guarded posts to the left in red, all other posts to
 * the right in grey, each side scaled to its own largest bin. Score runs up the vertical axis, as
 * in every Siaga chart, and the threshold τ is the line in the signal color. Guarded posts under the line are
 * the misses the bound is about; they are drawn hollow.
 */
function Butterfly({ histogram, tau, guards }: { histogram: ScoreHistogram; tau: number | null; guards: string }) {
  const id = useId()
  const [ref, { width }] = useElementSize<HTMLDivElement>()
  const { reducedMotion } = useMotion()
  const edges = histogram.bin_edges
  const maxPos = Math.max(...histogram.positive, 1)
  const maxNeg = Math.max(...histogram.negative, 1)
  // Square-root lengths, so a bin of 14 posts stays visible beside one of 2,000.
  const lenPos = (v: number) => Math.sqrt(v / maxPos) * half
  const lenNeg = (v: number) => Math.sqrt(v / maxNeg) * half
  const cx = width / 2
  const half = Math.max(cx - PAD.mid, 10)
  const yTau = tau === null ? null : yOf(tau)

  const bars = useMemo(
    () =>
      histogram.positive.map((pos, i) => {
        const yTop = yOf(edges[i + 1])
        const yBottom = yOf(edges[i])
        return { pos, neg: histogram.negative[i], yTop, h: Math.max(yBottom - yTop - 1, 0.5) }
      }),
    [histogram, edges],
  )

  return (
    <div ref={ref} className="relative w-full">
      {width > 0 ? (
        <svg width={width} height={H} role="img" aria-label={`Calibration scores of ${guards} and of all other posts, with the threshold τ${tau === null ? '' : ` at ${score(tau)}`}.`}>
          <defs>
            <clipPath id={`${id}-below`}>
              <m.rect
                x={0}
                width={width}
                height={H}
                initial={false}
                animate={{ y: yTau ?? H }}
                transition={{ duration: reducedMotion ? 0 : DURATION_MS.emph / 1000, ease: EASE.inOut }}
              />
            </clipPath>
            <clipPath id={`${id}-above`}>
              <m.rect
                x={0}
                width={width}
                initial={false}
                animate={{ height: yTau ?? H }}
                y={0}
                transition={{ duration: reducedMotion ? 0 : DURATION_MS.emph / 1000, ease: EASE.inOut }}
              />
            </clipPath>
          </defs>
          {[0, 0.01, 0.05, 0.1, 0.25, 0.5, 1].map((s) => (
            <g key={s}>
              <line x1={cx - PAD.mid + 12} x2={cx + PAD.mid - 12} y1={yOf(s)} y2={yOf(s)} stroke="var(--border)" />
              {/* The outline in the panel's color keeps the tick line out of the digits. */}
              <text
                x={cx}
                y={yOf(s) + 4}
                textAnchor="middle"
                strokeWidth={6}
                className="fill-ink-dim stroke-surface font-mono text-xs [paint-order:stroke]"
              >
                {s}
              </text>
            </g>
          ))}
          <g clipPath={`url(#${id}-above)`}>
            {bars.map((b, i) => (
              <g key={i}>
                <rect x={cx - PAD.mid - lenPos(b.pos)} y={b.yTop} width={lenPos(b.pos)} height={b.h} fill="var(--emergency)" />
                <rect x={cx + PAD.mid} y={b.yTop} width={lenNeg(b.neg)} height={b.h} fill="var(--ink-dim)" />
              </g>
            ))}
          </g>
          <g clipPath={`url(#${id}-below)`}>
            {bars.map((b, i) => (
              <g key={i}>
                <rect
                  x={cx - PAD.mid - lenPos(b.pos) + 0.75}
                  y={b.yTop + 0.75}
                  width={Math.max(lenPos(b.pos) - 1.5, 0)}
                  height={Math.max(b.h - 1.5, 0)}
                  fill="none"
                  stroke="var(--emergency)"
                  strokeWidth={1.5}
                />
                <rect x={cx + PAD.mid} y={b.yTop} width={lenNeg(b.neg)} height={b.h} fill="var(--ink-dim)" opacity={0.3} />
              </g>
            ))}
          </g>
          {yTau === null ? null : (
            <m.g initial={false} animate={{ y: yTau }} transition={{ duration: reducedMotion ? 0 : DURATION_MS.emph / 1000, ease: EASE.inOut }}>
              <line x1={0} x2={width} y1={0} y2={0} stroke="var(--signal)" strokeWidth={2} />
              <text x={width - 4} y={-6} textAnchor="end" className="fill-ink font-mono text-xs">
                τ
              </text>
            </m.g>
          )}
        </svg>
      ) : null}
      <p className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs text-ink-dim">
        <span>
          <span className="text-emergency">{guards}</span>, largest bin {count(maxPos)}; hollow below τ = missed
        </span>
        <span>other posts, largest bin {count(maxNeg)}; bar length is the square root</span>
      </p>
    </div>
  )
}

function HistogramTable({ histogram, guards }: { histogram: ScoreHistogram; guards: string }) {
  return (
    <DataTable
      caption={`Calibration score histogram: ${guards} and other posts`}
      head={['Score bin', guards.charAt(0).toUpperCase() + guards.slice(1), 'Other posts']}
      rows={histogram.positive.map((pos, i) => [
        `${histogram.bin_edges[i]}–${histogram.bin_edges[i + 1]}`,
        count(pos),
        count(histogram.negative[i]),
      ])}
    />
  )
}
