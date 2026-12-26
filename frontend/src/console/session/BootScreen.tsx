import { Loader, Play } from 'lucide-react'
import { useEffect, useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import type { EventSummary, Run } from '@/contract'
import { Button } from '@/shared/ui/button'
import { FEATURED_EVENT, OWN_MESSAGES, SPEEDS } from '../data/source'
import { formatDay, plural } from '../format'
import { OwnMessagesForm, type OwnDraft } from '../own/OwnMessagesForm'
import { MOCK_AVAILABLE, WAKE_LIMIT_MS, type OwnList, type Phase } from './use-console-session'

export interface BootScreenProps {
  phase: Exclude<Phase, { kind: 'running' }>
  /** The event the address asks for; OWN_MESSAGES opens the form for the visitor's own list. */
  initialEvent: string | null
  onStart: (eventId: string, speed: number) => void
  onStartOwn: (list: OwnList) => void
  onWatchRecorded: () => void
  onRetry: () => void
}

function Frame({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-1 items-start justify-center overflow-y-auto px-4 py-10 sm:items-center">
      <section aria-labelledby="boot-title" className="w-full max-w-md rounded-lg border border-border bg-surface p-6">
        <h2 id="boot-title" className="font-display text-2xl font-semibold">
          {title}
        </h2>
        <div className="mt-3 flex flex-col gap-4 text-sm">{children}</div>
      </section>
    </div>
  )
}

function useNow(intervalMs: number) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(timer)
  }, [intervalMs])
  return now
}

/** "Watch a recorded run"; primary where it is the one way to see the console. */
function RecordedButton({ onClick, primary = false }: { onClick: () => void; primary?: boolean }) {
  return (
    <>
      <Button variant={primary ? 'primary' : 'secondary'} onClick={onClick} className="self-start">
        Watch a recorded run
      </Button>
      {MOCK_AVAILABLE && (
        // Development and e2e builds only: the fixture-driven mock run needs no server.
        <a href="?source=mock" className="text-xs text-ink-dim underline underline-offset-4 hover:text-ink">
          Development build: play the mock run from the fixtures
        </a>
      )}
    </>
  )
}

/** Everything before a run plays: checking, waking, choosing an event, and the failure states. */
export function BootScreen({ phase, initialEvent, onStart, onStartOwn, onWatchRecorded, onRetry }: BootScreenProps) {
  const own = initialEvent === OWN_MESSAGES
  const [draft, setDraft] = useState<OwnDraft>({ text: '', urgent: new Set(), country: '', llm: false })
  switch (phase.kind) {
    case 'checking':
    case 'loading-recorded':
      return (
        <Frame title={phase.kind === 'checking' ? 'Connecting to the demo server' : 'Loading the recorded run'}>
          <p role="status" className="flex items-center gap-2 text-ink-dim">
            <Loader aria-hidden="true" className="size-4" />
            One moment.
          </p>
        </Frame>
      )
    case 'waking':
      return <Waking startedAt={phase.startedAt} onWatchRecorded={onWatchRecorded} />
    case 'unreachable':
      return (
        <Frame title="The live server is unavailable right now">
          <p className="text-ink-dim">
            {phase.status === 503
              ? 'It answers 503 (service unavailable), so no live replay can start.'
              : 'It did not answer within 90 seconds, so no live replay can start.'}{' '}
            A recorded run of the same console plays without it.
          </p>
          <div className="flex flex-wrap gap-2">
            <RecordedButton primary onClick={onWatchRecorded} />
            <Button variant="ghost" onClick={onRetry}>
              Try again
            </Button>
          </div>
        </Frame>
      )
    case 'busy':
      return <Busy retryAt={phase.retryAt} onRetry={onRetry} onWatchRecorded={onWatchRecorded} />
    case 'failed':
      return (
        <Frame title={own ? 'Your messages could not be sorted' : 'The run could not start'}>
          <p className="text-ink-dim">{phase.message}</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={onRetry}>Try again</Button>
            <RecordedButton onClick={onWatchRecorded} />
          </div>
        </Frame>
      )
    case 'gone':
      return (
        <Frame title="This run is over">
          <p className="text-ink-dim">
            The server no longer has it: on the public demo a run is deleted 24 hours after it began.
          </p>
          <Button variant="primary" onClick={onRetry} className="self-start">
            Start a new run
          </Button>
        </Frame>
      )
    case 'no-recording':
      return (
        <Frame title="No recorded run">
          <p className="text-ink-dim">{phase.message}</p>
          <Button onClick={onRetry} className="self-start">
            Try the live server
          </Button>
        </Frame>
      )
    case 'setup':
    case 'starting': {
      // A desk's own server has no disaster to replay.
      const replays = phase.events.length > 0
      return (
        <>
          {phase.kind === 'setup' && phase.open && phase.open.length > 0 && <OpenRuns runs={phase.open} />}
          {phase.mode === 'live' && (own || !replays) ? (
            <Frame title="Sort your own messages">
              <p className="text-ink-dim">
                Texts, posts or call notes about a disaster, in English. The gate puts requests for help and other urgent
                messages first and sets aside what nobody has to read.{' '}
                {replays && <AskLink to="?">Replay a disaster instead</AskLink>}
              </p>
              <OwnMessagesForm
                draft={draft}
                onChange={(next) => setDraft((draft) => ({ ...draft, ...next }))}
                demo={replays}
                starting={phase.kind === 'starting'}
                onStart={onStartOwn}
              />
            </Frame>
          ) : (
            <Setup
              events={phase.events}
              mock={phase.mode === 'mock'}
              starting={phase.kind === 'starting'}
              initialEvent={initialEvent}
              onStart={onStart}
            />
          )}
        </>
      )
    }
  }
}

/** What colleagues work on already, so that nobody starts a second run beside it. */
function OpenRuns({ runs }: { runs: Run[] }) {
  return (
    <nav aria-label="Open runs" className="flex flex-wrap items-center gap-x-4 border-b border-border px-4 text-sm">
      <span className="font-semibold">Open now</span>
      {runs.map((run) => (
        // A page load: the console opens the run of its address as it starts.
        <a
          key={run.id}
          href={`/console?run=${run.id}`}
          className="inline-flex min-h-11 items-center underline underline-offset-4 hover:text-ink-dim"
        >
          {run.event_name}, started {formatDay(run.created_at)}
        </a>
      ))}
    </nav>
  )
}

/** A link inside the start screen's text; only the address changes. */
function AskLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={to} className="text-ink underline underline-offset-4 hover:text-ink-dim">
      {children}
    </Link>
  )
}

function Waking({ startedAt, onWatchRecorded }: { startedAt: number; onWatchRecorded: () => void }) {
  const now = useNow(1000)
  const left = Math.max(0, Math.ceil((startedAt + WAKE_LIMIT_MS - now) / 1000))
  return (
    <Frame title="Waking the demo server">
      <p role="status" className="text-ink-dim">
        The free server sleeps when idle and takes about a minute to start. Checking every 5 seconds; giving up in{' '}
        <span className="font-mono text-ink tabular-nums">{left}</span> s.
      </p>
      <RecordedButton onClick={onWatchRecorded} />
    </Frame>
  )
}

function Busy({ retryAt, onRetry, onWatchRecorded }: { retryAt: number; onRetry: () => void; onWatchRecorded: () => void }) {
  const id = useId()
  const now = useNow(1000)
  const left = Math.max(0, Math.ceil((retryAt - now) / 1000))
  return (
    <Frame title="No replay slot is free">
      <p id={`${id}-wait`} role="timer" aria-live="off" className="text-ink-dim">
        Other visitors, or other tabs of yours, are running replays. A slot frees up in about{' '}
        <span className="font-mono text-ink tabular-nums">{left}</span> s.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button softDisabled={left > 0} aria-describedby={left > 0 ? `${id}-wait` : undefined} onClick={onRetry}>
          Try again
        </Button>
        <RecordedButton onClick={onWatchRecorded} />
      </div>
    </Frame>
  )
}

function Setup({
  events,
  mock,
  starting,
  initialEvent,
  onStart,
}: {
  events: EventSummary[]
  mock: boolean
  starting: boolean
  initialEvent: string | null
  onStart: (eventId: string, speed: number) => void
}) {
  const id = useId()
  const preferred =
    events.find((e) => e.id === initialEvent) ?? events.find((e) => e.id === FEATURED_EVENT) ?? events[0]
  const [eventId, setEventId] = useState(preferred?.id ?? '')
  const [speed, setSpeed] = useState<number>(300)
  const event = events.find((e) => e.id === eventId)

  return (
    <Frame title="Replay a disaster">
      <p className="text-ink-dim">
        Real posts from one event are sent to the gate at their original pace, sped up; gaps of more than half an hour
        in the data are cut short. Each post is either queued for a dispatcher or summarised below the threshold line.
        {!mock && (
          <>
            {' '}
            New here? <AskLink to="?source=recorded">Take the tour</AskLink> of a recorded run.
          </>
        )}
      </p>
      {mock && (
        <p className="rounded-md border border-verify px-3 py-2 text-xs text-verify">
          Mock run: synthetic fixture data for development and tests, not a real event or result.
        </p>
      )}
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (event && !starting) onStart(event.id, speed)
        }}
      >
        <label htmlFor={`${id}-event`} className="text-xs font-semibold text-ink-dim">
          Event
        </label>
        <select
          id={`${id}-event`}
          name="event"
          autoComplete="off"
          value={eventId}
          onChange={(e) => setEventId(e.target.value)}
          className="-mt-2 h-9 rounded-md border border-input bg-canvas px-2 text-base text-ink sm:text-sm pointer-coarse:min-h-11 pointer-coarse:text-base"
        >
          {events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name} ({e.year})
            </option>
          ))}
        </select>
        {event && (
          <p className="-mt-1 text-xs text-ink-dim">
            {plural(event.n_messages, 'labeled tweet')}, about{' '}
            <span className="font-mono tabular-nums">{Math.round(event.duration_s / 3600)}</span> hours of posts.
          </p>
        )}
        <label htmlFor={`${id}-speed`} className="text-xs font-semibold text-ink-dim">
          Speed
        </label>
        <select
          id={`${id}-speed`}
          name="speed"
          autoComplete="off"
          value={speed}
          onChange={(e) => setSpeed(Number(e.target.value))}
          className="-mt-2 h-9 rounded-md border border-input bg-canvas px-2 font-mono text-base text-ink tabular-nums sm:text-sm pointer-coarse:min-h-11 pointer-coarse:text-base"
        >
          {SPEEDS.map((s) => (
            <option key={s} value={s}>
              {s}×
            </option>
          ))}
        </select>
        <Button type="submit" variant="primary" softDisabled={starting} className="self-start">
          <Play aria-hidden="true" />
          {starting ? 'Starting…' : 'Start replay'}
        </Button>
      </form>
      {!mock && (
        <p className="border-t border-border pt-4 text-ink-dim">
          Have a list of your own? <AskLink to={`?event=${OWN_MESSAGES}`}>Sort your own messages</AskLink>
        </p>
      )}
    </Frame>
  )
}
