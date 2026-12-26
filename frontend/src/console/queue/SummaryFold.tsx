import { ChevronDown, Search } from 'lucide-react'
import { useEffect, useId, useState, type Ref } from 'react'
import type { SummaryPage } from '@/contract'
import { CountingNumber } from '@/shared/components/CountingNumber'
import { OriginLabel } from '@/shared/components/OriginLabel'
import { CLASS_LABEL, HUMAID_CLASSES } from '@/shared/lib/labels'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { formatEventTime, formatScore, plural } from '../format'
import type { RunSource } from '../data/source'
import { searchBelowLine, type ConsoleState } from '../data/store'
import { decodeEntities } from '@/shared/lib/entities'

/** Matches shown at first and added by "Load more"; the server sends pages of the same size. */
const PAGE = 20

/** The server's pages for one query, and how loading the next one went. */
type Remote = { query: string; page: SummaryPage | null; more: 'idle' | 'loading' | 'failed' }

/** The folded low-priority summary below the τ line: counts per class and "Search the summary". */
export function SummaryFold({
  state,
  source,
  ref,
}: {
  state: ConsoleState
  source: RunSource
  /** The button that opens the summary. */
  ref?: Ref<HTMLButtonElement>
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [remote, setRemote] = useState<Remote>({ query: '', page: null, more: 'idle' })
  const [localShown, setLocalShown] = useState({ query: '', count: PAGE })
  const trimmed = query.trim()
  const server = source.searchSummary

  useEffect(() => {
    if (!server || trimmed === '') return
    let cancelled = false
    const timer = setTimeout(() => {
      server(trimmed).then(
        (page) => !cancelled && setRemote({ query: trimmed, page, more: 'idle' }),
        () => !cancelled && setRemote({ query: trimmed, page: null, more: 'idle' }),
      )
    }, 300)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [server, trimmed])

  // The server's matches for this query; until they arrive, or when the search failed, the
  // messages this view holds.
  const page = server && remote.query === trimmed ? remote.page : null
  const local = trimmed === '' || page ? [] : searchBelowLine(state, trimmed, Infinity)
  const shown = localShown.query === trimmed ? localShown.count : PAGE
  const results =
    trimmed === ''
      ? null
      : page
        ? { items: page.items, total: page.total, more: page.next_cursor !== null }
        : { items: local.slice(0, shown), total: local.length, more: local.length > shown }

  const loadMore = () => {
    if (!page) return setLocalShown({ query: trimmed, count: shown + PAGE })
    const cursor = page.next_cursor
    if (!server || cursor === null || remote.more === 'loading') return
    // Only the pages this request extends take its answer: a new query starts over.
    const update = (next: Partial<Remote>) => setRemote((r) => (r.page === page ? { ...r, ...next } : r))
    update({ more: 'loading' })
    server(trimmed, cursor).then(
      (next) => update({ page: { ...next, items: [...page.items, ...next.items] }, more: 'idle' }),
      () => update({ more: 'failed' }),
    )
  }

  const counts = HUMAID_CLASSES.map((c) => ({ c, n: state.summary.by_class[c] })).filter(({ n }) => n > 0)

  return (
    <div className="rounded-lg border border-border bg-surface">
      <button
        ref={ref}
        type="button"
        aria-expanded={open}
        aria-controls={`${id}-body`}
        onClick={() => setOpen(!open)}
        className="flex w-full scroll-mt-14 items-center gap-2 rounded-lg px-4 py-3 text-left text-sm pointer-coarse:min-h-11"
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
              name="summary-search"
              autoComplete="off"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Words in the message"
              className="h-9 w-full rounded-md border border-input bg-canvas pr-3 pl-8 text-base text-ink placeholder:text-ink-dim sm:text-sm pointer-coarse:min-h-11 pointer-coarse:text-base"
            />
          </div>
          {!server && trimmed !== '' && (
            <p className="mt-1 text-xs text-ink-dim">Searching the messages this view has received.</p>
          )}
        </div>
        {results !== null && (
          <div className="mt-3">
            <p aria-live="polite" className="text-xs text-ink-dim">
              {plural(results.total, 'match', 'matches')}
              {results.items.length < results.total && `, newest ${results.items.length.toLocaleString('en-US')} shown`}
            </p>
            <ul className="mt-2 flex flex-col gap-2">
              {results.items.map((card) => (
                <li key={card.id} className="rounded-md border border-border bg-canvas px-3 py-2 text-sm">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-dim">
                    <span>{CLASS_LABEL[card.class]}</span>
                    <OriginLabel origin={card.origin} recorded={source.kind === 'recorded'} />
                    <span className="ml-auto font-mono tabular-nums">
                      g {formatScore(card.g, 2)}
                      {!source.own && ` · ${formatEventTime(card.t)}`}
                    </span>
                  </div>
                  <p className="mt-1 break-words whitespace-pre-line">{decodeEntities(card.text)}</p>
                </li>
              ))}
            </ul>
            {results.more && (
              <Button size="sm" className="mt-2" softDisabled={page !== null && remote.more === 'loading'} onClick={loadMore}>
                {page !== null && remote.more === 'loading' ? 'Loading…' : 'Load more'}
              </Button>
            )}
            {page !== null && remote.more === 'failed' && (
              <p role="status" className="mt-1 text-xs text-ink">
                The next matches did not load. Try again.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
