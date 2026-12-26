import { Download, Plus } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { apiUrl } from '@/shared/api/config'
import { formatPercent } from '@/shared/lib/labels'
import { Button } from '@/shared/ui/button'
import { CopyButton, CopyRunLink } from '../controls/CopyButton'
import { Fold } from '../controls/Fold'
import { useActionError } from '../controls/use-action-error'
import type { OwnMessages, RunSource } from '../data/source'
import { ReportLink } from '../report/ReportLink'
import { TeamLinks } from '../team/TeamLinks'
import type { ConsoleState } from '../data/store'
import { plural } from '../format'
import { MAX_MESSAGES, countText, resultsCsv, splitMessages } from './messages'

function save(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  // The browser still reads it after the click.
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** Ends the run for everyone who has it open. It asks once more, because no run starts again. */
function EndRun({ onEnd }: { onEnd: () => void }) {
  const [asked, setAsked] = useState(false)
  if (!asked) {
    return (
      <Button size="sm" onClick={() => setAsked(true)}>
        End this run
      </Button>
    )
  }
  return (
    <>
      <Button size="sm" onClick={onEnd}>
        End it for everyone
      </Button>
      <Button size="sm" variant="ghost" autoFocus onClick={() => setAsked(false)}>
        Keep it open
      </Button>
    </>
  )
}

/** The visitor's own list: how much of it is sorted, the result as a file, and ways to add to it. */
export function OwnMessagesControls({
  state,
  source,
  own,
  onNewRun,
}: {
  state: ConsoleState
  source: RunSource
  own: OwnMessages
  onNewRun: () => void
}) {
  const id = useId()
  const { error, run } = useActionError()
  const [sent, setSent] = useState(own.imported)
  const [text, setText] = useState('')
  const [adding, setAdding] = useState(false)
  const stopped = state.run?.status === 'stopped'
  // A program may have added messages that this view did not send.
  const total = Math.max(sent, state.decided)
  const share = total === 0 ? 0 : state.decided / total
  const room = MAX_MESSAGES - total
  const found = splitMessages(text)
  const more = found.slice(0, room)
  const importUrl = new URL(apiUrl(`/v1/runs/${source.info.runId}/import`), window.location.href).href
  const { reportKey } = source.info
  const curl = `curl ${importUrl} -H "Content-Type: application/json" -d '{"messages": ["Trapped on the roof in Naga"]}'`

  const add = async (event: FormEvent) => {
    event.preventDefault()
    if (more.length === 0 || adding) return
    setAdding(true)
    await run(async () => {
      const added = await own.add(more)
      setSent(sent + added)
      setText('')
    })
    setAdding(false)
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2 id={`${id}-title`} className="font-display text-xl font-semibold">
          Your messages
        </h2>
        <Button size="sm" onClick={onNewRun}>
          Start over
        </Button>
      </div>
      <div className="flex items-center gap-3 text-xs text-ink-dim">
        <span aria-live="polite">
          {state.decided.toLocaleString('en-US')} of {total.toLocaleString('en-US')} sorted
        </span>
        <div
          role="progressbar"
          aria-label="Messages sorted"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(share * 100)}
          className="h-1 flex-1 overflow-hidden rounded-full bg-surface-raised"
        >
          <div
            className="h-full origin-left bg-ink-dim transition-transform duration-[var(--dur-ui)] ease-out"
            style={{ transform: `scaleX(${share})` }}
          />
        </div>
        <span className="font-mono tabular-nums">{formatPercent(share, 0)}</span>
      </div>
      <Button
        className="self-start"
        onClick={() =>
          void run(async () => save(`siaga-${source.info.runId}.csv`, resultsCsv(state.cards, await own.below(), state.incidents)))
        }
      >
        <Download aria-hidden="true" />
        Download the result (CSV)
      </Button>
      {stopped && (
        <p className="text-xs text-ink-dim">
          This run has ended: on the public demo one lasts an hour, or 5 minutes without a viewer. Start over to sort more
          messages.
        </p>
      )}
      <div>
        <Fold summary={<h3 className="text-sm font-semibold">Work on this with others</h3>}>
          <div className="mt-2 mb-3 flex flex-col gap-2 text-xs text-ink-dim">
            <p>
              This link opens the same queue on another screen. Whoever has it reads every message and can act on it, so give
              it only to people who may.
            </p>
            <p className="flex flex-wrap items-center gap-2">
              <CopyRunLink runId={source.info.runId} />
              {!stopped && <EndRun onEnd={() => void run(source.stop)} />}
            </p>
          </div>
        </Fold>
        {source.info.teamKeys && (
          <Fold summary={<h3 className="text-sm font-semibold">Teams in the field</h3>}>
            <div className="mt-2 mb-3">
              <TeamLinks teamKeys={source.info.teamKeys} />
            </div>
          </Fold>
        )}
        {!stopped && (
          <>
            <Fold summary={<h3 className="text-sm font-semibold">Add messages</h3>}>
              <form className="mt-2 mb-3 flex flex-col gap-2" onSubmit={(event) => void add(event)}>
                <label htmlFor={`${id}-more`} className="text-xs font-semibold text-ink-dim">
                  More messages, one a line
                </label>
                <textarea
                  id={`${id}-more`}
                  name="more-messages"
                  autoComplete="off"
                  value={text}
                  rows={4}
                  aria-describedby={`${id}-count`}
                  onChange={(event) => setText(event.target.value)}
                  className="rounded-md border border-input bg-canvas px-3 py-2 text-base text-ink sm:text-sm pointer-coarse:text-base"
                />
                <p id={`${id}-count`} className="text-xs text-ink-dim">
                  {room > 0 ? countText(found.length, room) : `This run holds ${MAX_MESSAGES} messages, the most it takes.`}
                </p>
                <Button
                  type="submit"
                  softDisabled={more.length === 0 || adding}
                  aria-describedby={more.length === 0 ? `${id}-count` : undefined}
                  className="self-start"
                >
                  <Plus aria-hidden="true" />
                  {adding ? 'Adding…' : more.length === 0 ? 'Add messages' : `Add ${plural(more.length, 'message')}`}
                </Button>
              </form>
            </Fold>
            {reportKey && (
              <Fold summary={<h3 className="text-sm font-semibold">Take reports from phones</h3>}>
                <div className="mt-2 mb-3 flex flex-col gap-2 text-xs text-ink-dim">
                  <ReportLink reportKey={reportKey} />
                  <p>
                    An SMS or WhatsApp number can send here too. Enter this address as its webhook for incoming messages, in
                    the format Twilio posts:
                  </p>
                  <pre
                    tabIndex={0}
                    aria-label="Address for an SMS number"
                    className="rounded-md border border-border bg-surface p-3 font-mono leading-normal break-all whitespace-pre-wrap text-ink"
                  >
                    {new URL(apiUrl(`/v1/reports/${reportKey}`), window.location.href).href}
                  </pre>
                </div>
              </Fold>
            )}
            <Fold summary={<h3 className="text-sm font-semibold">Send them from a program</h3>}>
              <div className="mt-2 flex flex-col gap-2 text-xs text-ink-dim">
                <p>
                  No key is needed: whoever has this run&apos;s id can add to it. For a feed of your own without the limit of{' '}
                  {MAX_MESSAGES}, run the server yourself.
                </p>
                <pre
                  tabIndex={0}
                  aria-label="Command that adds a message"
                  className="rounded-md border border-border bg-surface p-3 font-mono leading-normal break-all whitespace-pre-wrap text-ink"
                >
                  {curl}
                </pre>
                <p className="flex flex-wrap items-center gap-2">
                  <CopyButton text={curl} label="Copy the command" />
                </p>
              </div>
            </Fold>
          </>
        )}
      </div>
      {error && <p className="text-xs text-ink">{error}</p>}
    </section>
  )
}
