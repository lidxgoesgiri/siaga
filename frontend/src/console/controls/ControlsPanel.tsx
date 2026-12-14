import { Copy, Cpu, Pause, Play, ShieldCheck, ShieldOff, Square, Unplug } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { Alpha, LlmState } from '@/contract'
import { AlphaDial } from '@/shared/components/AlphaDial'
import { CountingNumber } from '@/shared/components/CountingNumber'
import { OriginLabel } from '@/shared/components/OriginLabel'
import { apiUrl } from '@/shared/api/config'
import { formatAlpha, formatPercent } from '@/shared/lib/labels'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { useLatest } from '@/shared/hooks/use-latest'
import { DURATION_MS } from '@/shared/motion/tokens'
import { formatScore } from '../format'
import { SPEEDS, type RunSource } from '../data/source'
import type { ConsoleState } from '../data/store'
import { GuaranteePanel } from './GuaranteePanel'

export interface ControlsPanelProps {
  state: ConsoleState
  source: RunSource
  onNewRun: () => void
}

/** Right column: guarantees, the α dial, replay controls, metrics, the LLM switch and "Try a message". */
export function ControlsPanel({ state, source, onNewRun }: ControlsPanelProps) {
  return (
    <div className="flex flex-col gap-6 px-4 py-4">
      <ReplayControls state={state} source={source} onNewRun={onNewRun} />
      <DialControl state={state} source={source} />
      <GuardrailControl state={state} source={source} />
      <GuaranteePanel guarantee={state.guarantee} alphaOptions={source.info.alphaOptions} />
      <Metrics state={state} />
      <LlmControls llm={state.llm} source={source} />
      <TryMessageBox state={state} source={source} />
    </div>
  )
}

function useActionError() {
  const [error, setError] = useState<string | null>(null)
  const run = async (task: () => Promise<void>) => {
    setError(null)
    try {
      await task()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The request failed.')
    }
  }
  return { error, run }
}

function ReplayControls({ state, source, onNewRun }: ControlsPanelProps) {
  const id = useId()
  const { error, run } = useActionError()
  const status = state.run?.status ?? 'playing'
  const speed = state.run?.speed ?? source.info.speed
  const progress = state.run?.progress ?? 0
  const speeds: number[] = SPEEDS.includes(speed as (typeof SPEEDS)[number]) ? [...SPEEDS] : [...SPEEDS, speed].sort((a, b) => a - b)
  const statusText = { playing: 'Playing', paused: 'Paused', stopped: 'Stopped' }[status]

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline gap-2">
        <h2 id={`${id}-title`} className="font-display text-xl font-semibold">
          Replay
        </h2>
        <span className="text-sm text-ink-dim">{source.info.eventName}</span>
      </div>
      {source.kind === 'live' && <RunIdLine runId={source.info.runId} />}
      <div className="flex items-center gap-3 text-xs text-ink-dim">
        <span aria-live="polite">{statusText}</span>
        <div
          role="progressbar"
          aria-label="Replay progress"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress * 100)}
          className="h-1 flex-1 overflow-hidden rounded-full bg-surface-raised"
        >
          <div
            className="h-full origin-left bg-ink-dim transition-transform duration-[var(--dur-ui)] ease-out"
            style={{ transform: `scaleX(${progress})` }}
          />
        </div>
        <span className="font-mono tabular-nums">{formatPercent(progress, 0)}</span>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {status === 'stopped' ? (
          <Button variant="primary" onClick={onNewRun}>
            <Play aria-hidden="true" />
            New replay
          </Button>
        ) : status === 'paused' ? (
          <Button variant="primary" onClick={() => void run(source.play)}>
            <Play aria-hidden="true" />
            Resume
          </Button>
        ) : (
          <Button onClick={() => void run(source.pause)}>
            <Pause aria-hidden="true" />
            Pause
          </Button>
        )}
        <Button inert={status === 'stopped'} onClick={() => void run(source.stop)}>
          <Square aria-hidden="true" />
          Stop
        </Button>
        <label className="ml-auto flex flex-col gap-1 text-xs text-ink-dim">
          Speed
          <select
            value={speed}
            disabled={status === 'stopped'}
            onChange={(event) => void run(() => source.setSpeed(Number(event.target.value)))}
            className="h-9 rounded-md border border-input bg-canvas px-2 font-mono text-sm text-ink tabular-nums disabled:border-border disabled:text-ink-dim pointer-coarse:min-h-11"
          >
            {speeds.map((value) => (
              <option key={value} value={value}>
                {value}×
              </option>
            ))}
          </select>
        </label>
      </div>
      {error && <p className="text-xs text-ink">{error}</p>}
    </section>
  )
}

function DialControl({ state, source }: { state: ConsoleState; source: RunSource }) {
  const { error, run } = useActionError()
  const [pendingAlpha, setPendingAlpha] = useState<Alpha | null>(null)
  const current = state.alpha ?? source.info.alphaOptions[0]?.alpha ?? 0.05
  const value = pendingAlpha ?? current
  const disabledReason = source.kind === 'recorded' ? 'The dial is off while a recorded run plays.' : null

  // Once the server confirms the choice, its alpha shows again (and any later change with it).
  if (pendingAlpha !== null && state.alpha === pendingAlpha) setPendingAlpha(null)

  const shareAt = state.guarantee?.read_share ?? null
  return (
    <section aria-label="Alpha dial" className="flex flex-col gap-2">
      <AlphaDial
        options={source.info.alphaOptions}
        value={value}
        label="Missed-urgent limit α"
        disabledReason={disabledReason}
        onChange={(alpha) => {
          setPendingAlpha(alpha)
          void run(async () => {
            try {
              await source.setAlpha(alpha)
            } catch (e) {
              setPendingAlpha(null)
              throw e
            }
          })
        }}
      />
      <p className="text-xs text-ink-dim">
        Safer means more to read: a smaller α lowers the threshold, so more messages land above the line. Read share now:{' '}
        <CountingNumber
          value={shareAt ?? 0}
          format={(n) => (shareAt === null ? '–' : formatPercent(n))}
          durationMs={DURATION_MS.emph}
          className="text-ink"
        />
        .
      </p>
      {error && <p className="text-xs text-ink">{error}</p>}
    </section>
  )
}

/** The run's id, for the read-only MCP tools (POST /mcp) and the REST API. */
function RunIdLine({ runId }: { runId: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex flex-col gap-1 text-xs text-ink-dim">
      <p className="flex flex-wrap items-center gap-2">
        Run <code className="font-mono text-ink">{runId}</code>
        <Button
          variant="ghost"
          size="sm"
          aria-label="Copy the run id"
          onClick={() => {
            void navigator.clipboard?.writeText(runId).then(
              () => setCopied(true),
              () => setCopied(false),
            )
          }}
        >
          <Copy aria-hidden="true" />
          Copy
        </Button>
        <span role="status">{copied ? 'Copied' : ''}</span>
      </p>
      <p>
        Agents can read this run with the read-only MCP tools at{' '}
        <code className="font-mono text-ink">{apiUrl('/mcp')}</code>.
      </p>
    </div>
  )
}

/** The shift-response guardrail: its switch, and the last step it took. */
function GuardrailControl({ state, source }: { state: ConsoleState; source: RunSource }) {
  const id = useId()
  const { error, run } = useActionError()
  const [auto, setAuto] = useState<boolean | undefined>(source.info.autoGuardrail)
  const setGuardrail = source.setGuardrail
  const last = state.guardrail.at(-1)
  const stopped = state.run?.status === 'stopped'

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${id}-title`} className="font-display text-xl font-semibold">
          Shift guardrail
        </h2>
        {setGuardrail && auto !== undefined && (
          <Button
            size="sm"
            aria-pressed={auto}
            inert={stopped}
            aria-describedby={`${id}-note`}
            onClick={() => void run(async () => setAuto(await setGuardrail(!auto)))}
          >
            {auto ? <ShieldCheck aria-hidden="true" /> : <ShieldOff aria-hidden="true" />}
            Lower α on alarm
          </Button>
        )}
      </div>
      <p id={`${id}-note`} className="text-xs text-ink-dim">
        {setGuardrail && auto !== undefined && (auto ? 'On. ' : 'Off. ')}
        When a guarantee&apos;s alarm fires on the dataset&apos;s labels, Siaga lowers α to the next certified step by
        itself and logs the evidence. It never raises α, so it can only send more messages to people.
        {setGuardrail ? '' : ' It runs on the live server, not in a recorded run.'}
      </p>
      {last && (
        <p role="status" className="rounded-md border border-border bg-surface px-3 py-2 text-xs text-ink">
          <span className="font-semibold">
            Lowered α from {formatAlpha(last.from)} to {formatAlpha(last.to)}
          </span>
          : the {last.score === 's0' ? 'urgent-message' : 'request'} miss rate&apos;s lower bound reached{' '}
          {formatPercent(last.fnr_lcb)} ({last.running_missed} of {last.running_n} missed), above {formatAlpha(last.from)}.
          {state.guardrail.length > 1 && ` ${state.guardrail.length} steps so far.`}
        </p>
      )}
      {error && <p className="text-xs text-ink">{error}</p>}
    </section>
  )
}

/** Messages per second over the last five seconds of wall time, sampled four times a second. */
function useRate(decided: number): number {
  const samples = useRef<{ at: number; decided: number }[]>([])
  const latest = useLatest(decided)
  const [rate, setRate] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now()
      samples.current = [...samples.current.filter((s) => now - s.at <= 5000), { at: now, decided: latest.current }]
      const first = samples.current[0]
      const last = samples.current.at(-1)
      if (!first || !last || last.at === first.at) return setRate(0)
      setRate(Math.max(0, (last.decided - first.decided) / ((last.at - first.at) / 1000)))
    }, 250)
    return () => clearInterval(timer)
  }, [latest])
  return rate
}

function Metrics({ state }: { state: ConsoleState }) {
  const rate = useRate(state.decided)
  const g = state.guarantee
  const items = [
    { label: 'Messages per second', value: rate, format: (n: number) => n.toFixed(1) },
    { label: 'Decided', value: state.decided },
    { label: 'Read by people', value: g?.read_share ?? 0, format: (n: number) => (g?.read_share == null ? '–' : formatPercent(n)) },
    { label: 'Promoted by the LLM', value: g?.promoted ?? state.cards.filter((c) => c.promoted).length },
    { label: 'Audit samples', value: g?.audited ?? state.audit.length },
    {
      label: 'Combined miss rate upper bound',
      value: g?.guarantees[0]?.fnr_ucb ?? 0,
      format: (n: number) => (g?.guarantees[0]?.fnr_ucb == null ? '–' : formatPercent(n)),
    },
  ]
  return (
    <section aria-labelledby="metrics-title" className="flex flex-col gap-2">
      <h2 id="metrics-title" className="font-display text-xl font-semibold">
        Load
      </h2>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
        {items.map((item) => (
          <div key={item.label} className="flex flex-col">
            <dt className="text-ink-dim">{item.label}</dt>
            <dd className="text-sm text-ink">
              <CountingNumber value={item.value} format={item.format} />
            </dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

const BREAKER_REASON: Record<string, string> = {
  simulated: 'simulated',
  quota: 'quota used up',
  errors: 'provider errors',
  auth: 'no API key set, or the provider rejected it',
}

function LlmControls({ llm, source }: { llm: LlmState | null; source: RunSource }) {
  const id = useId()
  const { error, run } = useActionError()
  const open = llm?.breaker === 'open'
  const simulated = llm?.mode === 'simulated_down'
  const downText = `LLM down${llm?.reason ? ` (${BREAKER_REASON[llm.reason] ?? llm.reason})` : ''}`
  const inertReason = source.kind === 'recorded' ? 'The LLM switch is off while a recorded run plays.' : null

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
      <h2 id={`${id}-title`} className="font-display text-xl font-semibold">
        LLM extraction
      </h2>
      <div className="flex flex-wrap items-center gap-3">
        {/* Two layers cross-fade (160 ms) when the breaker opens or closes. */}
        <span role="status" className="relative inline-grid rounded-[2px] border border-input px-2 py-0.5 text-xs font-semibold">
          <span
            className={cn('col-start-1 row-start-1 inline-flex items-center gap-1 text-ink transition-opacity duration-[160ms]', open ? 'opacity-0' : 'opacity-100')}
            aria-hidden={open}
          >
            <Cpu aria-hidden="true" className="size-3.5" /> LLM on
          </span>
          <span
            className={cn('col-start-1 row-start-1 inline-flex items-center gap-1 text-ink-dim transition-opacity duration-[160ms]', open ? 'opacity-100' : 'opacity-0')}
            aria-hidden={!open}
          >
            <Unplug aria-hidden="true" className="size-3.5" /> {downText}
          </span>
        </span>
        {llm?.quota_left !== null && llm?.quota_left !== undefined && (
          <span className="text-xs text-ink-dim">
            <span className="font-mono text-ink tabular-nums">{llm.quota_left}</span> calls left
          </span>
        )}
      </div>
      <Button
        aria-pressed={simulated}
        inert={inertReason !== null}
        aria-describedby={`${id}-note`}
        onClick={() => void run(() => source.setLlm(simulated ? 'on' : 'simulated_down'))}
        className="self-start"
      >
        Simulate LLM down
      </Button>
      <p id={`${id}-note`} className="text-xs text-ink-dim">
        {inertReason ??
          (open
            ? 'Extraction has stopped. The gate still filters every message and both guarantees still apply; new cards show no extracted fields.'
            : 'The LLM fills in needs, place and people for queued messages and can move a message up, never down.')}
      </p>
      {error && <p className="text-xs text-ink">{error}</p>}
    </section>
  )
}

function TryMessageBox({ state, source }: { state: ConsoleState; source: RunSource }) {
  const id = useId()
  const [text, setText] = useState('')
  // The id the API gave the message: its card's text may be masked or match another post.
  const [sentId, setSentId] = useState<string | null>(null)
  const { error, run } = useActionError()
  const reason = source.tryMessageDisabledReason
  const sentCard = sentId ? [...state.cards, ...state.audit, ...state.below].find((c) => c.id === sentId) : undefined

  return (
    <details className="group rounded-lg border border-border bg-surface">
      <summary className="cursor-pointer list-none rounded-lg px-4 py-3 text-sm font-semibold pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
        Try a message
      </summary>
      <form
        className="flex flex-col gap-2 border-t border-border px-4 py-3"
        onSubmit={(event) => {
          event.preventDefault()
          const body = text.trim()
          if (!body || reason) return
          void run(async () => {
            setSentId(await source.tryMessage(body))
            setText('')
          })
        }}
      >
        <p id={`${id}-warning`} className="text-xs text-ink">
          Sent to a free LLM provider that may log text. Do not enter personal data.
        </p>
        <label htmlFor={`${id}-text`} className="text-xs font-semibold text-ink-dim">
          Message
        </label>
        <textarea
          id={`${id}-text`}
          value={text}
          maxLength={4096}
          rows={3}
          aria-describedby={`${id}-warning${reason ? ` ${id}-reason` : ''}`}
          onChange={(event) => setText(event.target.value)}
          className="rounded-md border border-input bg-canvas px-3 py-2 text-sm text-ink"
        />
        <Button type="submit" inert={reason !== null || text.trim() === ''} aria-describedby={reason ? `${id}-reason` : undefined} className="self-start">
          Send to the gate
        </Button>
        {reason && (
          <p id={`${id}-reason`} className="text-xs text-ink-dim">
            {reason}
          </p>
        )}
        {error && <p className="text-xs text-ink">{error}</p>}
        {sentId && (
          <p aria-live="polite" className="flex flex-wrap items-center gap-1.5 text-xs text-ink-dim">
            {sentCard ? (
              <>
                {sentCard.passed ? 'Passed the gate' : sentCard.promoted ? 'Promoted by the LLM' : 'Below the line'} (g{' '}
                <span className="font-mono tabular-nums">{formatScore(sentCard.g, 2)}</span>)
                <OriginLabel origin={sentCard.origin} />
                {sentCard.extraction?.status === 'quota' && <span>no extraction: quota</span>}
              </>
            ) : (
              'Sent. Waiting for the decision on the stream.'
            )}
          </p>
        )}
      </form>
    </details>
  )
}
