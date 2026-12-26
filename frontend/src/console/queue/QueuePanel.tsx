import { ArrowDown, Check, ListFilter } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ActionRequest, Card, Draft, Receipt } from '@/contract'
import { CountingNumber } from '@/shared/components/CountingNumber'
import { ThresholdLine } from '@/shared/components/ThresholdLine'
import { formatAlpha } from '@/shared/lib/labels'
import { Button } from '@/shared/ui/button'
import { DURATION_MS, EASE, exitDuration } from '@/shared/motion/tokens'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import type { RunSource } from '../data/source'
import { inQueue, type ConsoleState } from '../data/store'
import { plural } from '../format'
import { Drafts } from './Drafts'
import { QueueCard, type OpenMenu } from './QueueCard'
import { SummaryFold } from './SummaryFold'
import { canAssign } from './status'
import type { QueueActions } from './use-actions'

const PAGE = 40

/** New P0 card: 240 ms in the console motion table; an alpha re-sort takes --dur-emph. */
const ENTER_MS = 240

export interface QueuePanelProps {
  state: ConsoleState
  source: RunSource
  actions: QueueActions
  /** Urgent cards without an action, and all cards in the queue; the Queue tab shows the same number. */
  counts: { urgent: number; queued: number }
  /** Set by the map: focus this card. The nonce makes a repeated request count. */
  focusRequest: { id: string; nonce: number } | null
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)
}

export function QueuePanel({ state, source, actions, counts, focusRequest }: QueuePanelProps) {
  const { animate } = useMotionPreference()
  const [limit, setLimit] = useState(PAGE)
  const [activeId, setActiveId] = useState<string | null>(null)
  // While an action menu is open the order holds still, and so do the drafts above it, so the card
  // does not move under the pointer; new cards wait and are counted until the menu closes.
  const [menu, setMenu] = useState<{ id: string; menu: OpenMenu; order: string[]; drafts: Draft[] } | null>(null)
  const [unactionedOnly, setUnactionedOnly] = useState(false)
  const [fetched, setFetched] = useState<Record<string, Receipt>>({})
  const refs = useRef(new Map<string, HTMLElement>())
  const summaryRef = useRef<HTMLButtonElement>(null)
  const recorded = source.kind === 'recorded'
  const offReason = source.actionsDisabledReason

  /** Puts a card on the list, however far down it is. */
  const reveal = (id: string) => {
    setLimit(Math.max(limit, state.cards.findIndex((c) => c.id === id) + 1))
    setMenu(null)
    setActiveId(id)
  }

  // A new request from the map puts its card on the list; the effect below then focuses it.
  const [lastRequest, setLastRequest] = useState(focusRequest)
  if (focusRequest !== lastRequest) {
    setLastRequest(focusRequest)
    if (focusRequest) reveal(focusRequest.id)
  }

  // With the filter on, a card that can still be undone stays, and so does the active card: it
  // must not go away with the focus.
  const cards = unactionedOnly
    ? state.cards.filter((c) => c.action === null || actions.waiting.has(c.id) || c.id === activeId)
    : state.cards
  // It also stays when new cards push it past the limit.
  const listed = cards.filter((c, index) => index < limit || c.id === activeId)
  const hidden = cards.length - listed.length

  const byId = new Map(state.cards.map((c) => [c.id, c]))
  const above = menu
    ? menu.order.map((id) => byId.get(id)).filter((c): c is Card => c !== undefined)
    : listed
  const held = menu ? cards.filter((c) => !menu.order.includes(c.id)).length : 0
  const openMenu = (id: string, next: OpenMenu) =>
    setMenu(next ? { id, menu: next, order: above.map((c) => c.id), drafts: menu?.drafts ?? state.drafts } : null)
  const auditShown = state.audit.slice(0, PAGE)
  const visible = [...above, ...auditShown]
  const activeIndex = visible.findIndex((c) => c.id === activeId)
  const tabStopId = activeIndex === -1 ? (visible[0]?.id ?? null) : activeId

  const focusNextFrame = useCallback((id: string, options?: FocusOptions) => {
    // By then Motion has measured the list. It would take an earlier scroll for cards on the move.
    requestAnimationFrame(() => {
      const card = refs.current.get(id)
      const item = card?.parentElement
      if (!card || !item) return
      // Motion moves an item with a transform; without it the browser scrolls to where the card will rest.
      const { transform } = item.style
      item.style.transform = 'none'
      card.focus(options)
      item.style.transform = transform
    })
  }, [])
  useEffect(() => {
    if (focusRequest) focusNextFrame(focusRequest.id)
  }, [focusRequest, focusNextFrame])

  const focusCard = (id: string, options?: FocusOptions) => {
    setActiveId(id)
    focusNextFrame(id, options)
  }

  const act = (card: Card, request: ActionRequest, options?: FocusOptions) => {
    actions.act(card, request)
    // The button that was just pressed goes away; the card takes its focus.
    focusCard(card.id, options)
  }

  const loadReceipt = useCallback(
    (id: string) => {
      if (!source.fetchReceipt || fetched[id]) return
      void source.fetchReceipt(id).then(
        (receipt) => setFetched((f) => ({ ...f, [id]: receipt })),
        () => undefined,
      )
    },
    [source, fetched],
  )

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'Escape' && menu) {
      event.preventDefault()
      const id = menu.id
      setMenu(null)
      focusCard(id)
      return
    }
    if (isTypingTarget(event.target)) return
    if (event.key === 'j' || event.key === 'k') {
      if (visible.length === 0) return
      event.preventDefault()
      const base = activeIndex === -1 ? (event.key === 'j' ? -1 : visible.length) : activeIndex
      const next = Math.min(visible.length - 1, Math.max(0, base + (event.key === 'j' ? 1 : -1)))
      const id = visible[next]?.id
      if (id) focusCard(id)
      return
    }
    // The other shortcuts act on a card.
    const current = visible[activeIndex === -1 ? 0 : activeIndex]
    if (!current || offReason) return
    switch (event.key) {
      case 'a':
        if (current.action !== null || !inQueue(current)) return
        event.preventDefault()
        act(current, { action: 'acknowledge' })
        return
      case 't':
        if (!canAssign(current)) return
        event.preventDefault()
        setActiveId(current.id)
        openMenu(current.id, 'assign')
        return
      case 'x':
        if (current.action?.action === 'wrong_class') return
        event.preventDefault()
        setActiveId(current.id)
        openMenu(current.id, 'wrong_class')
        return
      case 'u':
        if (!actions.waiting.has(current.id)) return
        event.preventDefault()
        actions.undo(current.id)
        return
    }
  }

  const goToSummary = () => {
    summaryRef.current?.scrollIntoView({ block: 'start' })
    summaryRef.current?.focus({ preventScroll: true })
  }

  const layoutMs = state.snapshots > 0 ? DURATION_MS.emph : ENTER_MS
  const layoutTransition = { duration: layoutMs / 1000, ease: EASE.inOut }

  const renderCard = (card: Card) => (
    <motion.div
      key={card.id}
      layout={animate ? 'position' : false}
      initial={animate ? { opacity: 0, y: -12 } : false}
      animate={{ opacity: 1, y: 0 }}
      exit={animate ? { opacity: 0, transition: { duration: exitDuration(ENTER_MS) / 1000 } } : { opacity: 0, transition: { duration: 0 } }}
      transition={{ duration: ENTER_MS / 1000, ease: EASE.out, layout: layoutTransition }}
      role="listitem"
    >
      <QueueCard
        ref={(node) => {
          if (node) refs.current.set(card.id, node)
          else refs.current.delete(card.id)
        }}
        card={card}
        receipt={state.receipts[card.id] ?? fetched[card.id] ?? null}
        recorded={recorded}
        active={card.id === tabStopId}
        menu={menu?.id === card.id ? menu.menu : null}
        onMenuChange={(next) => openMenu(card.id, next)}
        onFocusCard={() => setActiveId(card.id)}
        // Its button is on screen, so the list holds still.
        onAction={(request) => act(card, request, { preventScroll: true })}
        onUndo={actions.waiting.has(card.id) ? () => actions.undo(card.id) : null}
        error={actions.errors[card.id] ?? null}
        actionsOff={offReason !== null}
        showTime={!source.own}
        onLoadReceipt={source.fetchReceipt ? () => loadReceipt(card.id) : null}
      />
    </motion.div>
  )

  const figure = (n: number) => <span className="font-mono text-ink tabular-nums">{n.toLocaleString('en-US')}</span>
  const reading = state.guarantee?.reading
  const failed = Object.keys(actions.errors).length
  const undoable = actions.waiting.size

  return (
    <section aria-labelledby="queue-title" className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-col gap-1 border-b border-border px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="queue-title" className="font-display text-xl font-semibold">
            Queue
          </h2>
          {offReason === null && (
            <Button
              size="sm"
              aria-pressed={unactionedOnly}
              className="aria-pressed:border-ink aria-pressed:bg-surface-raised"
              onClick={() => {
                setUnactionedOnly(!unactionedOnly)
                setActiveId(null)
              }}
            >
              {unactionedOnly ? <Check aria-hidden="true" /> : <ListFilter aria-hidden="true" />}
              Unactioned only
            </Button>
          )}
        </div>
        <p className="text-xs text-ink-dim">
          {figure(counts.urgent)} urgent to act on · {figure(counts.queued)} in the queue, requests for help first
        </p>
        {reading?.from_top && (
          <p className="text-xs text-ink-dim">
            To meet 90% of the posts labelled urgent so far, read {figure(reading.from_top)} from the top; in the order they
            came, {figure(reading.in_order)}.
          </p>
        )}
        {offReason === null ? (
          <p id="queue-shortcuts" className="text-xs text-ink-dim pointer-coarse:hidden">
            With the queue focused: <kbd className="font-mono">j</kbd>/<kbd className="font-mono">k</kbd> move,{' '}
            <kbd className="font-mono">a</kbd> acknowledge, <kbd className="font-mono">t</kbd> assign,{' '}
            <kbd className="font-mono">x</kbd> wrong class, <kbd className="font-mono">u</kbd> undo.
          </p>
        ) : (
          <p id="queue-actions-disabled" className="text-xs text-ink-dim">
            {offReason}
          </p>
        )}
        <p role="status" className={failed > 0 ? 'text-xs text-ink' : 'sr-only'}>
          {failed > 0
            ? `${plural(failed, 'action was', 'actions were')} not saved: ${failed === 1 ? 'its card shows' : 'their cards show'} why.`
            : undoable > 0 && `${plural(undoable, 'action')} can still be undone.`}
        </p>
      </header>
      <div
        className="min-h-0 flex-1 scroll-pb-20 overflow-y-auto px-3 pt-3"
        data-testid="queue-scroll"
        onClickCapture={(event) => {
          // The first click may have moved another button under the pointer: the second one of a
          // double click must not press that.
          if (event.detail > 1) event.stopPropagation()
        }}
      >
        <Drafts
          drafts={menu?.drafts ?? state.drafts}
          cards={byId}
          recorded={recorded}
          teamKeys={source.info.teamKeys}
          waiting={actions.waiting}
          errors={actions.errors}
          onDecide={
            offReason === null
              ? (draft, decision) => {
                  setMenu(null)
                  actions.decide(draft, decision)
                }
              : null
          }
          onUndo={(id) => {
            setMenu(null)
            actions.undo(id)
          }}
          onShowCard={(id) => {
            reveal(id)
            focusNextFrame(id)
          }}
        />
        <div
          role="group"
          aria-label="Queue cards"
          aria-describedby={offReason === null ? 'queue-shortcuts' : 'queue-actions-disabled'}
          aria-keyshortcuts={offReason === null ? 'j k a t x u' : 'j k'}
          onKeyDown={onKeyDown}
          className="flex flex-col gap-2 pb-3"
        >
          {held > 0 && (
            <p className="px-1 text-xs text-ink-dim">
              {held} new {held === 1 ? 'card waits' : 'cards wait'} until you close the open menu.
            </p>
          )}
          <div role="list" aria-label="Dispatcher queue" className="flex flex-col gap-2">
            <AnimatePresence initial={false}>{above.map(renderCard)}</AnimatePresence>
          </div>
          {cards.length === 0 && (
            <p className="px-1 py-6 text-sm text-ink-dim">
              {state.cards.length > 0
                ? 'Every card in the queue has an action. Turn off “Unactioned only” to see them.'
                : state.run?.status === 'stopped'
                  ? 'No message reached the queue in this run.'
                  : 'No message has reached the queue yet.'}
            </p>
          )}
          {hidden > 0 && (
            <Button size="sm" className="self-start" onClick={() => setLimit(limit + PAGE)}>
              Show {Math.min(PAGE, hidden)} more of {hidden}
            </Button>
          )}
          {/* The line stays at the bottom edge while its place in the list is further down. Its padding
              keeps the button 12 px from a card's buttons as they scroll under it (WCAG 2.5.8), and it
              is wider than the cards to cover the ring of the current one. */}
          <motion.div
            layout={animate ? 'position' : false}
            transition={layoutTransition}
            className="sticky bottom-0 z-10 -mx-1 flex items-center gap-3 bg-canvas px-1 py-3"
          >
            <ThresholdLine
              label={state.alpha === null ? 'the line' : `limit ${formatAlpha(state.alpha)}`}
              description="Threshold line: messages above it are read by people; the summary below is not."
              className="min-w-0 flex-1"
              viewTransition
            />
            <Button size="sm" variant="ghost" className="px-2" onClick={goToSummary}>
              <span>
                <span className="sr-only">Go to </span>
                Summary (<CountingNumber value={state.summary.total} />) · Audit (<CountingNumber value={state.audit.length} />)
              </span>
              <ArrowDown aria-hidden="true" />
            </Button>
          </motion.div>
          <SummaryFold ref={summaryRef} state={state} source={source} />
          {state.audit.length > 0 && (
            <div className="flex flex-col gap-2">
              <h3 className="px-1 pt-2 text-xs font-semibold text-verify">
                Audit samples below the line ({state.audit.length.toLocaleString('en-US')})
              </h3>
              <div role="list" aria-label="Audit samples" className="flex flex-col gap-2">
                <AnimatePresence initial={false}>{auditShown.map(renderCard)}</AnimatePresence>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
