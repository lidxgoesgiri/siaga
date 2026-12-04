import { ChevronDown, Search } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import type { Card } from '@/contract'
import { CountingNumber } from '@/shared/components/CountingNumber'
import { OriginLabel } from '@/shared/components/OriginLabel'
import { CLASS_LABEL, HUMAID_CLASSES } from '@/shared/lib/labels'
import { cn } from '@/shared/lib/utils'
import { formatEventTime, formatScore, plural } from '../format'
import type { RunSource } from '../data/source'
import { searchBelowLine, type ConsoleState } from '../data/store'
import { decodeEntities } from '@/shared/lib/entities'

/** The folded low-priority summary below the τ line: counts per class and "Search the summary". */
export function SummaryFold({ state, source }: { state: ConsoleState; source: RunSource }) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [remote, setRemote] = useState<{ query: string; items: Card[] | null; error: boolean }>({
    query: '',
    items: null,
    error: false,
  })
  const trimmed = query.trim()
  const server = source.searchSummary

  useEffect(() => {
    if (!server || trimmed === '') return
    let cancelled = false
    const timer = setTimeout(() => {
      server(trimmed).then(
        (items) => !cancelled && setRemote({ query: trimmed, items, error: false }),
        () => !cancelled && setRemote({ query: trimmed, items: null, error: true }),
      )
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [server, trimmed])

  const results: Card[] | null =
    trimmed === ''
      ? null
      : server
        ? remote.query === trimmed && !remote.error
          ? remote.items
          : searchBelowLine(state, trimmed)
        : searchBelowLine(state, trimmed)

  const counts = HUMAID_CLASSES.map((c) => ({ c, n: state.summary.by_class[c] })).filter(({ n }) => n > 0)

  return (
    <div className="rounded-lg border border-border bg-surface">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-body`}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-2 rounded-lg px-4 py-3 text-left text-sm pointer-coarse:min-h-11"
      >
        <span className="font-semibold">Summary below the line</span>
        <span className="text-ink-dim">
          <CountingNumber value={state.summary.total} className="text-ink" /> messages
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn('ml-auto size-4 transition-transform duration-[var(--dur-micro)]', open && 'rotate-180')}
        />
      </button>
      <div id={`${id}-body`} hidden={!open} className="border-t border-border px-4 py-3">
        {counts.length === 0 ? (
          <p className="text-xs text-ink-dim">Nothing below the line yet.</p>
        ) : (
          <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-xs">
            {counts.map(({ c, n }) => (
              <div key={c} className="contents">
                <dt className="text-ink-dim">{CLASS_LABEL[c]}</dt>
                <dd className="text-right font-mono text-ink tabular-nums">{n.toLocaleString('en-US')}</dd>
              </div>
            ))}
          </dl>
        )}
        <div className="mt-3">
          <label htmlFor={`${id}-q`} className="text-xs font-semibold text-ink-dim">
            Search the summary
          </label>
          <div className="relative mt-1">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-ink-dim" />
            <input
              id={`${id}-q`}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Words in the message"
              className="h-9 w-full rounded-md border border-input bg-canvas pr-3 pl-8 text-sm text-ink placeholder:text-ink-dim pointer-coarse:min-h-11"
            />
          </div>
          {!server && trimmed !== '' && (
            <p className="mt-1 text-xs text-ink-dim">Searching the messages this view has received.</p>
          )}
        </div>
        {results !== null && (
          <div className="mt-3" aria-live="polite">
            <p className="text-xs text-ink-dim">{plural(results.length, 'match', 'matches')}</p>
            <ul className="mt-2 flex flex-col gap-2">
              {results.slice(0, 20).map((card) => (
                <li key={card.id} className="rounded-md border border-border bg-canvas px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-dim">
                    <span>{CLASS_LABEL[card.class]}</span>
                    <OriginLabel origin={card.origin} recorded={source.kind === 'recorded'} />
                    <span className="ml-auto font-mono tabular-nums">
                      g {formatScore(card.g, 2)} · {formatEventTime(card.t)}
                    </span>
                  </div>
                  <p className="mt-1 break-words">{decodeEntities(card.text)}</p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}
