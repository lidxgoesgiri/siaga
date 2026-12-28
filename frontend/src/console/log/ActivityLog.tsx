import { Download } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Button } from '@/shared/ui/button'
import { Fold } from '../controls/Fold'
import { saveFile } from '../csv'
import type { RunSource } from '../data/source'
import type { ConsoleState } from '../data/store'
import { formatClock, plural } from '../format'
import { activityLog, logCsv } from './activity-log'
import { SealedLog } from './SealedLog'

/** Entries in the list; the file holds all of them. */
const LISTED = 100

const date = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const dayOf = (iso: string) => date.format(new Date(iso))

/** Who proposed, checked and decided what, and when: to look up during a shift and to keep after it. */
export function ActivityLog({
  state,
  runId,
  recorded,
  sealedLog,
}: {
  state: ConsoleState
  runId: string
  recorded?: boolean
  sealedLog?: RunSource['sealedLog']
}) {
  const [open, setOpen] = useState(false)
  const entries = useMemo(() => activityLog(state), [state])
  const newest = entries.slice(-LISTED).reverse()
  return (
    <Fold
      onToggle={setOpen}
      summary={
        <>
          <h3 className="text-sm font-semibold">Activity log</h3>
          <span className="text-xs text-ink-dim">{plural(entries.length, 'entry', 'entries')}</span>
        </>
      }
    >
      {open && (
        <div className="mt-1 mb-3 flex flex-col gap-2 text-xs">
          {entries.length === 0 ? (
            <p className="text-ink-dim">Nothing yet. The steps of the agents and what people decide will stand here.</p>
          ) : (
            <>
              <p className="text-ink-dim">
                What the agents did and what people decided, newest first, in UTC.
                {entries.length > LISTED && ` The file holds all ${entries.length.toLocaleString('en-US')}.`}
              </p>
              <ol
                aria-label="Activity, newest first"
                tabIndex={0}
                className="max-h-80 overflow-y-auto rounded-md border border-border bg-canvas px-3 py-1"
              >
                {newest.map(({ at, who, about, what }, index) => {
                  const day = dayOf(at)
                  const above = newest[index - 1]
                  return (
                    <li key={entries.length - index} className="grid grid-cols-[4rem_minmax(0,1fr)] gap-x-2 py-1.5">
                      <time dateTime={at} className="font-mono text-ink-dim tabular-nums">
                        {(!above || dayOf(above.at) !== day) && <span className="block">{day}</span>}
                        {formatClock(at).replace(' UTC', '')}
                      </time>
                      <span className="min-w-0 break-words">
                        <span className="flex gap-x-1.5">
                          <span className="font-semibold">{who}</span>
                          <span className="truncate text-ink-dim">{about}</span>
                        </span>
                        {what}
                      </span>
                    </li>
                  )
                })}
              </ol>
              <Button size="sm" className="self-start" onClick={() => saveFile(`siaga-log-${runId}.csv`, logCsv(entries))}>
                <Download aria-hidden="true" />
                Download the log (CSV)
              </Button>
            </>
          )}
          {sealedLog && <SealedLog runId={runId} recorded={recorded} load={sealedLog} />}
        </div>
      )}
    </Fold>
  )
}
