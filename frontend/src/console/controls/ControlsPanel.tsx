import { Cpu, Pause, Play, ShieldCheck, ShieldOff, Square, Unplug } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { per_event as readOrders } from '@eval/results/queue_order.json'
import type { Alpha, Card, LlmState } from '@/contract'
import { AlphaDial } from '@/shared/components/AlphaDial'
import { CountingNumber } from '@/shared/components/CountingNumber'
import { OriginLabel } from '@/shared/components/OriginLabel'
import { formatAlpha, formatPercent } from '@/shared/lib/labels'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { useLatest } from '@/shared/hooks/use-latest'
import { DURATION_MS } from '@/shared/motion/tokens'
import { formatScore, noDetails } from '../format'
import { SPEEDS, type RunSource } from '../data/source'
import { inQueue, type ConsoleState } from '../data/store'
import { ActivityLog } from '../log/ActivityLog'
import { LabelCheck } from '../own/LabelCheck'
import { OwnMessagesControls } from '../own/OwnMessagesControls'
import { SpotCheck } from '../own/SpotCheck'
import { ReportLink } from '../report/ReportLink'
import { TeamLinks } from '../team/TeamLinks'
import { CopyButton, CopyRunLink } from './CopyButton'
import { Fold } from './Fold'
import { GuaranteePanel } from './GuaranteePanel'
import { useActionError } from './use-action-error'

export interface ControlsPanelProps {
  state: ConsoleState
  source: RunSource
  onNewRun: () => void
  /** Asks the queue to focus a card (and the phone layout to switch to the queue tab). */
  onShowCard: (id: string) => void
  /** The guided tour shows, which has the one primary button of the view. */
  touring?: boolean
}

/**
 * Right column: guarantees, the α dial, replay controls, metrics, the LLM switch and "Try a message".
 * The visitor's own messages have no replay to control and no labels to raise an alarm; a person
 * can check what the line set aside instead.
 */
export function ControlsPanel({ state, source, onNewRun, onShowCard, touring = false }: ControlsPanelProps) {
  const { own } = source
  return (
    <div className="divide-y divide-border px-4 *:py-4">
      {own ? (
        <OwnMessagesControls state={state} source={source} own={own} onNewRun={onNewRun} />
      ) : (
        <ReplayControls state={state} source={source} onNewRun={onNewRun} touring={touring} />
      )}
      {own && <LabelCheck state={state} source={source} own={own} />}
      <DialControl state={state} source={source} />
      {own ? <SpotCheck state={state} source={source} own={own} /> : <GuardrailControl state={state} source={source} />}
      <GuaranteePanel guarantee={state.guarantee} alphaOptions={source.info.alphaOptions} own={own !== undefined} />
      <Metrics state={state} />
      <LlmControls llm={state.llm} source={source} />
      {!own && <TryMessageBox state={state} source={source} onShowCard={onShowCard} />}
      {!own && source.info.teamKeys && (
        <section aria-labelledby="teams-title">
          <Fold
            summary={
              <h2 id="teams-title" className="font-display text-xl font-semibold">
                Teams in the field
              </h2>
            }
          >
            <div className="mt-2">
              <TeamLinks teamKeys={source.info.teamKeys} />
            </div>
          </Fold>
        </section>
      )}
    </div>
  )
}

function ReplayControls({ state, source, onNewRun, touring }: Omit<ControlsPanelProps, 'onShowCard'>) {
  const id = useId()
  const { error, run } = useActionError()
  const status = state.run?.status ?? 'playing'
  const speed = state.run?.speed ?? source.info.speed
  const progress = state.run?.progress ?? 0
  const speeds: number[] = SPEEDS.includes(speed as (typeof SPEEDS)[number]) ? [...SPEEDS] : [...SPEEDS, speed].sort((a, b) => a - b)
  const statusText = { playing: 'Playing', paused: 'Paused', stopped: 'Stopped' }[status]
  const main = touring ? 'secondary' : 'primary'

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id={`${id}-title`} className="font-display text-xl font-semibold">
          Replay
        </h2>
        {status !== 'stopped' && (
          <Button size="sm" onClick={onNewRun}>
            {source.kind === 'recorded' ? 'Try the live server' : 'Switch event'}
          </Button>
        )}
        <p className="w-full text-sm text-ink-dim">{source.info.eventName}</p>
      </div>
      {source.kind === 'live' && <RunIdLine runId={source.info.runId} />}
      <div className="flex items-center gap-3 text-xs text-ink-dim">
        <span id={`${id}-status`} aria-live="polite">
          {statusText}
        </span>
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
        <span className="font-mono tabular-nums">{formatPercent(progress)}</span>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {status === 'stopped' ? (
          <Button variant={main} onClick={onNewRun}>
            <Play aria-hidden="true" />
            New replay
          </Button>
        ) : status === 'paused' ? (
          <Button variant={main} onClick={() => void run(source.play)}>
            <Play aria-hidden="true" />
            Resume
          </Button>
        ) : (
          <Button onClick={() => void run(source.pause)}>
            <Pause aria-hidden="true" />
            Pause
          </Button>
        )}
        <Button
          softDisabled={status === 'stopped'}
          aria-describedby={status === 'stopped' ? `${id}-status` : undefined}
          onClick={() => void run(source.stop)}
        >
          <Square aria-hidden="true" />
          Stop
        </Button>
        {status !== 'stopped' && (
          <label className="ml-auto flex flex-col gap-1 text-xs text-ink-dim">
            Speed
            <select
              name="replay-speed"
              autoComplete="off"
              value={speed}
              onChange={(event) => void run(() => source.setSpeed(Number(event.target.value)))}
              className="h-9 rounded-md border border-input bg-canvas px-2 font-mono text-base text-ink tabular-nums sm:text-sm pointer-coarse:min-h-11 pointer-coarse:text-base"
            >
              {speeds.map((value) => (
                <option key={value} value={value}>
                  {value}×
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {error && <p className="text-xs text-ink">{error}</p>}
      <ActivityLog
        state={state}
        runId={source.info.runId}
        recorded={source.kind === 'recorded'}
        sealedLog={source.sealedLog}
      />
    </section>
  )
}

function DialControl({ state, source }: { state: ConsoleState; source: RunSource }) {
  const { error, run } = useActionError()
  const [pendingAlpha, setPendingAlpha] = useState<Alpha | null>(null)
  const current = state.alpha ?? source.info.alphaOptions.find((o) => o.selectable)?.alpha ?? 0.05
  const value = pendingAlpha ?? current
  const disabledReason = source.kind === 'recorded' ? 'The dial is off while a recorded run plays.' : null

  // Once the server confirms the choice, its alpha shows again (and any later change with it).
  if (pendingAlpha !== null && state.alpha === pendingAlpha) setPendingAlpha(null)

  const shareAt = state.guarantee?.read_share ?? null
  const order = readOrders.find((e) => e.event === source.info.eventId)
  return (
    <section aria-label="Alpha dial" data-tour-place="dial" className="flex flex-col gap-2">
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
        Above the line now:{' '}
        <CountingNumber
          value={shareAt ?? 0}
          format={(n) => (shareAt === null ? '–' : formatPercent(n))}
          durationMs={DURATION_MS.emph}
          className="text-ink"
        />{' '}
        of the messages. A smaller α misses fewer and keeps more.
      </p>
      {typeof order?.read_for_90 === 'number' && <ReadShares queue={order.read_for_90} arrival={order.arrival_for_90} />}
      {error && <p className="text-xs text-ink">{error}</p>}
    </section>
  )
}

/** What the order of the queue is worth: how much of the event has to be read, from its top and as it came. */
function ReadShares({ queue, arrival }: { queue: number; arrival: number }) {
  const id = useId()
  const orders = [
    ['In queue order', queue, 'text-ink'],
    ['As they came', arrival, 'text-ink-dim'],
  ] as const
  return (
    <div role="group" aria-labelledby={id} className="mt-1 flex flex-col gap-1 text-xs">
      <p id={id} className="font-semibold text-ink">
        Read to meet 90% of the urgent messages
      </p>
      <dl className="flex flex-col gap-1">
        {orders.map(([label, share, tone]) => (
          <div key={label} className={cn('grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-x-2', tone)}>
            <dt>{label}</dt>
            <dd className="grid grid-cols-[minmax(0,1fr)_2.5rem] items-center gap-x-2 font-mono tabular-nums">
              <span aria-hidden="true" className="h-2 rounded-r-sm bg-border">
                <span className="block h-full rounded-r-sm bg-current" style={{ width: `${share * 100}%` }} />
              </span>
              <span className="text-right">{formatPercent(share, 0)}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-ink-dim">Shares of this whole event, measured at α 5%.</p>
    </div>
  )
}

/** The run's id, for the read-only MCP tools (POST /mcp) and the REST API, and the way to it from another screen. */
function RunIdLine({ runId }: { runId: string }) {
  return (
    <p className="flex flex-wrap items-center gap-2 text-xs text-ink-dim">
      Run <code className="font-mono text-ink">{runId}</code>
      <CopyButton text={runId} label="Copy the run id" />
      <CopyRunLink runId={runId} />
    </p>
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
  const title = (
    <h2 id={`${id}-title`} className="font-display text-xl font-semibold">
      Shift guardrail
    </h2>
  )
  const what =
    'When a guarantee’s alarm fires on the dataset’s labels, Siaga lowers α to the next certified step by itself and logs the evidence. It never raises α, so it can only send more messages to people.'

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
      {setGuardrail && auto !== undefined ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            {title}
            <Button
              size="sm"
              aria-pressed={auto}
              softDisabled={stopped}
              aria-describedby={`${id}-note`}
              onClick={() => void run(async () => setAuto(await setGuardrail(!auto)))}
            >
              {auto ? <ShieldCheck aria-hidden="true" /> : <ShieldOff aria-hidden="true" />}
              Lower α on alarm
            </Button>
          </div>
          <p id={`${id}-note`} className="text-xs text-ink-dim">
            {stopped ? 'The run has stopped.' : auto ? 'On.' : 'Off.'} {what}
          </p>
        </>
      ) : (
        <Fold
          summary={
            <>
              {title}
              <span className="text-xs text-ink-dim">Live server only</span>
            </>
          }
        >
          <p className="mt-2 text-xs text-ink-dim">{what}</p>
        </Fold>
      )}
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
    { label: 'Promoted by the LLM', value: g?.promoted ?? state.cards.filter((c) => c.promoted).length },
    { label: 'Audit samples', value: g?.audited ?? state.audit.length },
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

function llmNote({ own, simulated, open }: { own: boolean; simulated: boolean; open: boolean }): string {
  if (own && simulated) return 'Off: no text of yours goes to an AI provider, and fixed rules draft the assignments.'
  if (own) return 'On: it reads the messages you add while it is on. An external AI provider gets up to 20 calls with them and may log the text.'
  if (open) return 'Extraction has stopped. The gate still filters every message and both guarantees still apply; new cards show no extracted fields.'
  return 'The LLM fills in needs, place and people for requests for help. It also reads the messages just below the line and can move one up, never down. A run keeps most of its calls for the incident agent and the messages you type: a card that got none shows no extracted fields, and its receipt says why.'
}

function LlmControls({ llm, source }: { llm: LlmState | null; source: RunSource }) {
  const id = useId()
  const { error, run } = useActionError()
  const open = llm?.breaker === 'open'
  const simulated = llm?.mode === 'simulated_down'
  // Such a run starts with the model off, as a choice and not as a drill.
  const own = source.own !== undefined
  const downText =
    own && simulated ? 'LLM off' : `LLM down${llm?.reason ? ` (${BREAKER_REASON[llm.reason] ?? llm.reason})` : ''}`
  const offReason = source.kind === 'recorded' ? 'The LLM switch is off while a recorded run plays.' : null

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
        aria-pressed={own ? !simulated : simulated}
        softDisabled={offReason !== null}
        aria-describedby={`${id}-note`}
        onClick={() => void run(() => source.setLlm(simulated ? 'on' : 'simulated_down'))}
        className="self-start"
      >
        {own ? 'Use the language model' : 'Simulate LLM down'}
      </Button>
      <p id={`${id}-note`} className="text-xs text-ink-dim">
        {offReason && `${offReason} `}
        {llmNote({ own, simulated, open })}
      </p>
      {error && <p className="text-xs text-ink">{error}</p>}
    </section>
  )
}

/** Where a message that a person sent ended up, and the way to its card. */
function Outcome({ card, onShowCard }: { card: Card; onShowCard: (id: string) => void }) {
  return (
    <>
      <span>
        {card.passed
          ? 'Passed the gate'
          : card.promoted
            ? 'Promoted by the LLM'
            : card.distress_word
              ? `In the queue by a word of distress (“${card.distress_word}”)`
              : 'Below the line'}{' '}
        (g <span className="font-mono tabular-nums">{formatScore(card.g, 2)}</span>)
      </span>
      <OriginLabel origin={card.origin} />
      {card.extraction?.status === 'quota' && <span>{noDetails('quota')}</span>}
      {inQueue(card) && (
        <Button size="sm" onClick={() => onShowCard(card.id)}>
          Show in queue
        </Button>
      )}
    </>
  )
}

function TryMessageBox({ state, source, onShowCard }: Omit<ControlsPanelProps, 'onNewRun'>) {
  const id = useId()
  const [text, setText] = useState('')
  // The ids the API gave the messages typed here: a card's text may be masked or match another post.
  const [typed, setTyped] = useState<string[]>([])
  const [submitting, setSubmitting] = useState(false)
  const { error, run } = useActionError()
  const offReason = source.tryMessageDisabledReason
  // What the button still waits for.
  const reason = offReason ?? (text.trim() === '' ? 'Write a message first.' : null)
  const seen = [...state.cards, ...state.audit, ...state.below]
  const sentId = typed.at(-1)
  const sentCard = seen.find((c) => c.id === sentId)
  const reportKey = offReason === null && state.run?.status !== 'stopped' ? source.info.reportKey : undefined
  // In a replay only what a person sent is live: typed here, or a report through the link.
  const report = seen
    .filter((c) => c.origin === 'live' && !typed.includes(c.id))
    .reduce<Card | undefined>((newest, c) => (newest && newest.received_at >= c.received_at ? newest : c), undefined)

  return (
    <section aria-labelledby={`${id}-title`}>
      <Fold
        summary={
          <h2 id={`${id}-title`} className="font-display text-xl font-semibold">
            Try a message
          </h2>
        }
      >
        <form
          className="mt-2 flex flex-col gap-2"
          onSubmit={async (event) => {
            event.preventDefault()
            if (reason || submitting) return
            setSubmitting(true)
            await run(async () => {
              setTyped([...typed, await source.tryMessage(text.trim())])
              setText('')
            })
            setSubmitting(false)
          }}
        >
          <p id={`${id}-warning`} className="text-xs text-ink">
            Sent to an external AI model that may log text. Do not enter personal data.
          </p>
          <label htmlFor={`${id}-text`} className="text-xs font-semibold text-ink-dim">
            Message
          </label>
          <textarea
            id={`${id}-text`}
            name="try-message"
            autoComplete="off"
            value={text}
            maxLength={4096}
            rows={3}
            aria-describedby={`${id}-warning${offReason ? ` ${id}-reason` : ''}`}
            onChange={(event) => setText(event.target.value)}
            className="rounded-md border border-input bg-canvas px-3 py-2 text-base sm:text-sm text-ink pointer-coarse:text-base"
          />
          <Button
            type="submit"
            softDisabled={reason !== null || submitting}
            aria-describedby={reason ? `${id}-reason` : undefined}
            className="self-start"
          >
            {submitting ? 'Sending…' : 'Send to the gate'}
          </Button>
          {reason && (
            <p id={`${id}-reason`} className="text-xs text-ink-dim">
              {reason}
            </p>
          )}
          {error && <p className="text-xs text-ink">{error}</p>}
          {sentId && (
            <p aria-live="polite" className="flex flex-wrap items-center gap-1.5 text-xs text-ink-dim">
              {sentCard ? <Outcome card={sentCard} onShowCard={onShowCard} /> : 'Sent. Waiting for the decision on the stream.'}
            </p>
          )}
        </form>
        {reportKey && (
          <div className="mt-4 flex flex-col gap-2">
            <h3 className="text-sm font-semibold">Or send one from a phone</h3>
            <ReportLink reportKey={reportKey} />
            <p aria-live="polite" className="flex flex-wrap items-center gap-1.5 text-xs text-ink-dim">
              {report ? (
                <>
                  <span className="line-clamp-2 w-full text-ink">“{report.text}”</span>
                  <Outcome card={report} onShowCard={onShowCard} />
                </>
              ) : (
                'No report has come in through it yet.'
              )}
            </p>
          </div>
        )}
      </Fold>
    </section>
  )
}
