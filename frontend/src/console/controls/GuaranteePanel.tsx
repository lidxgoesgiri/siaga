import { AlertOctagon, ShieldAlert, ShieldCheck, ShieldOff } from 'lucide-react'
import { motion, useAnimationControls } from 'motion/react'
import { useEffect, useRef } from 'react'
import type { AlphaOption, GuaranteeState, GuaranteeUpdated } from '@/contract'
import { useThrottledValue } from '@/shared/hooks/use-throttled-value'
import { formatAlpha, formatPercent } from '@/shared/lib/labels'
import { cn } from '@/shared/lib/utils'
import { COUNTER_MAX_HZ } from '@/shared/motion/tokens'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { formatScore } from '../format'
import { Fold } from './Fold'

const TITLES = {
  s0: { title: 'Urgent messages, combined', score: 's₀' },
  s1: { title: 'Requests for help', score: 's₁' },
} as const

export interface GuaranteePanelProps {
  guarantee: GuaranteeUpdated | null
  alphaOptions: readonly AlphaOption[]
  /** The run sorts the visitor's own messages: nobody has labelled them, so nothing is measured on them. */
  own?: boolean
}

/** Both guarantees: calibration bound, running miss rate and its bounds, and the alarm. */
export function GuaranteePanel({ guarantee: live, alphaOptions, own = false }: GuaranteePanelProps) {
  // guarantee.updated comes at most 4 times a second; the panel holds to the same rate.
  const guarantee = useThrottledValue(live, 1000 / COUNTER_MAX_HZ)
  const alarm = guarantee?.guarantees.some((g) => g.active && g.alarm) ?? false

  return (
    <section aria-labelledby="guarantee-title" className="flex flex-col gap-3">
      <h2 id="guarantee-title" className="font-display text-xl font-semibold">
        Guarantees
      </h2>
      {guarantee === null ? (
        <p className="text-sm text-ink-dim">Waiting for the first guarantee update.</p>
      ) : (
        <>
          {guarantee.guarantees.map((state) => (
            <GuaranteeCard
              key={state.score}
              state={state}
              own={own}
              reason={
                alphaOptions
                  .find((o) => o.alpha === guarantee.alpha)
                  ?.entries.find((e) => e.score === state.score)?.reason ?? null
              }
            />
          ))}
          <p className="text-xs text-ink-dim">
            Each bound holds with {formatPercent(1 - guarantee.delta, 0)} confidence while new posts resemble the
            calibration data
            {own &&
              ': posts from 18 past disasters, unless this desk trained a model of its own. The less yours are like them, the less it says'}
            . The LLM is not part of it.
            {!own && ' The running bounds hold at every moment of the run, however often they are read.'}
          </p>
          {(guarantee.corrections ?? 0) > 0 &&
            (guarantee.guarantees[0]?.label_source === 'dataset' ? (
              <p className="text-xs text-ink-dim">
                <span className="font-mono text-ink tabular-nums">{guarantee.corrections}</span>{' '}
                {guarantee.corrections === 1 ? 'message has' : 'messages have'} a dispatcher&apos;s &ldquo;wrong
                class&rdquo;, which replaces the dataset label in the running miss rates.
              </p>
            ) : (
              <p className="text-xs text-ink-dim">
                <span className="font-mono text-ink tabular-nums">{guarantee.corrections}</span> dispatcher{' '}
                {guarantee.corrections === 1 ? 'correction' : 'corrections'}. Without dataset labels they are no random
                sample, so this run&apos;s miss rate is not measured and the guardrail does not act on them.
              </p>
            ))}
        </>
      )}
      <AlarmAnnouncer alarm={alarm} />
    </section>
  )
}

function GuaranteeCard({ state, reason, own }: { state: GuaranteeState; reason: string | null; own: boolean }) {
  const { animate } = useMotionPreference()
  const flash = useAnimationControls()
  const wasAlarm = useRef(state.alarm)
  const alarm = state.active && state.alarm
  // Over the limit so far, on too few messages to tell.
  const above = state.active && !alarm && (state.fnr_running ?? 0) > state.alpha
  const measured = state.active && !own
  const { title, score } = TITLES[state.score]

  useEffect(() => {
    if (alarm && !wasAlarm.current && animate) {
      // One flash (2 × 300 ms), then the panel stays red. It never pulses.
      void flash.start({ opacity: [0, 1, 0], transition: { duration: 0.6, times: [0, 0.5, 1] } })
    }
    wasAlarm.current = alarm
  }, [alarm, animate, flash])

  return (
    <div
      data-alarm={alarm || undefined}
      className={cn(
        'relative overflow-hidden rounded-lg border bg-surface p-4',
        alarm ? 'border-emergency' : 'border-border',
      )}
    >
      {alarm && <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[3px] bg-emergency" />}
      <motion.span
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={flash}
        className="pointer-events-none absolute inset-0 bg-emergency/15"
      />
      <h3 className="text-sm font-semibold">
        {title} <span className="font-mono text-ink-dim">({score})</span>
      </h3>
      <p
        className={cn(
          'mt-1 flex items-center gap-1.5 text-sm font-semibold',
          !measured ? 'text-ink-dim' : alarm ? 'text-emergency' : above ? 'text-ink' : 'text-verify',
        )}
      >
        {!measured ? (
          <ShieldOff aria-hidden="true" className="size-4" />
        ) : alarm ? (
          <AlertOctagon aria-hidden="true" className="size-4" />
        ) : above ? (
          <ShieldAlert aria-hidden="true" className="size-4" />
        ) : (
          <ShieldCheck aria-hidden="true" className="size-4" />
        )}
        {!state.active
          ? `Not active at α ${formatAlpha(state.alpha)}`
          : own
            ? 'Not measured on these messages'
            : alarm
              ? 'Alarm'
              : above
                ? 'No alarm, but above α so far'
                : 'Guarantee holds'}
      </p>
      {!state.active && reason && <p className="mt-1 text-xs text-ink-dim">{reason}</p>}
      {alarm && (
        <p className="mt-1 text-xs text-ink">
          The running miss rate&apos;s lower bound ({formatPercent(state.fnr_lcb)}) is above α ({formatAlpha(state.alpha)}): there
          is evidence this run misses more urgent messages than the limit allows.
        </p>
      )}
      {above && (
        <p className="mt-1 text-xs text-ink">
          {state.running_missed} of {state.running_n} labelled urgent messages are too few to tell: the miss rate may be
          as low as {formatPercent(state.fnr_lcb)}, under α ({formatAlpha(state.alpha)}).
        </p>
      )}
      {state.active && !alarm && !above && (
        <p className="mt-1 text-xs text-ink-dim">
          {own ? 'The line is set to miss at most' : 'At most'} {formatAlpha(state.alpha)} of these{own ? '' : ' missed'}, with{' '}
          {formatPercent(1 - state.delta * 2, 0)} confidence for both bounds together.
        </p>
      )}
      {!own && (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            <Stat label="Running miss rate vs α" value={`${formatPercent(state.fnr_running)} vs ${formatAlpha(state.alpha)}`} />
            {/* Each running bound is held at its own δ, so the two together leave out 2δ. */}
            <Stat
              label={`${formatPercent(1 - state.delta * 2, 0)} CI`}
              value={state.fnr_lcb === null ? '–' : `${formatPercent(state.fnr_lcb)}–${formatPercent(state.fnr_ucb)}`}
            />
          </dl>
          <p className="mt-1 text-xs text-ink-dim">
            {state.label_source === 'dataset' ? (
              <>
                <span className="font-mono tabular-nums">
                  {state.running_missed.toLocaleString('en-US')} of {state.running_n.toLocaleString('en-US')}
                </span>{' '}
                missed, by the dataset’s labels.
              </>
            ) : (
              'Not measured: these messages have no dataset labels.'
            )}
          </p>
        </>
      )}
      <div className="mt-3 border-t border-border pt-1">
        <Fold summary={<span className="text-xs font-semibold">Calibration details</span>}>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
            <Stat label="δ" value={formatScore(state.delta, 3)} />
            <Stat label="n calibration" value={state.n.toLocaleString('en-US')} />
            <Stat label="k missed in calibration" value={state.k === null ? '–' : String(state.k)} />
            <Stat label="τ" value={state.tau === null ? '–' : formatScore(state.tau, 4)} />
            <Stat label="Upper bound (calibration)" value={formatPercent(state.ucb, 2)} />
          </dl>
        </Fold>
      </div>
    </div>
  )
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-ink-dim">{label}</dt>
      <dd className="font-mono text-sm text-ink tabular-nums">{value}</dd>
    </div>
  )
}

/** Announces a new alarm once with role="alert": the text appears when the alarm starts. */
function AlarmAnnouncer({ alarm }: { alarm: boolean }) {
  return (
    <div role="alert" className="sr-only">
      {alarm ? 'Guarantee alarm: the running miss rate is above the limit.' : ''}
    </div>
  )
}
