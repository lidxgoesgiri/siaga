import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { ActionRequest, Card, Receipt } from '@/contract'
import { CountingNumber } from '@/shared/components/CountingNumber'
import { ThresholdLine } from '@/shared/components/ThresholdLine'
import { formatAlpha } from '@/shared/lib/labels'
import { Button } from '@/shared/ui/button'
import { useLatest } from '@/shared/hooks/use-latest'
import { DURATION_MS, EASE, exitDuration } from '@/shared/motion/tokens'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import type { RunSource } from '../data/source'
import type { ConsoleState } from '../data/store'
import { QueueCard, type OpenMenu } from './QueueCard'
import { SummaryFold } from './SummaryFold'

const PAGE = 40

/** New P0 card: 240 ms in the console motion table; an alpha re-sort takes --dur-emph. */
const ENTER_MS = 240

export interface QueuePanelProps {
  state: ConsoleState
  source: RunSource
  /** Set by the map: focus this card. The nonce makes a repeated request count. */
  focusRequest: { id: string; nonce: number } | null
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)
}

export function QueuePanel({ state, source, focusRequest }: QueuePanelProps) {
  const { animate } = useMotionPreference()
  const [limit, setLimit] = useState(PAGE)
  const [activeId, setActiveId] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ id: string; menu: OpenMenu } | null>(null)
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [fetched, setFetched] = useState<Record<string, Receipt>>({})
  const refs = useRef(new Map<string, HTMLElement>())
  const recorded = source.kind === 'recorded'

  // While an action menu is open the order holds still, so the card does not move under the
  // pointer; new cards wait and are counted until the menu closes.
  const [frozen, setFrozen] = useState<string[] | null>(null)
  const latest = useLatest({ cards: state.cards, limit })
  useEffect(() => {
    // Freeze on opening or closing a menu only, not on later queue changes.
    const { cards, limit: shown } = latest.current
    setFrozen(menu ? cards.slice(0, shown).map((c) => c.id) : null)
  }, [menu, latest])
  const byId = new Map(state.cards.map((c) => [c.id, c]))
  const above = frozen
    ? frozen.map((id) => byId.get(id)).filter((c): c is Card => c !== undefined)
    : state.cards.slice(0, limit)
  const held = frozen ? state.cards.filter((c) => !frozen.includes(c.id)).length : 0
  const auditShown = state.audit.slice(0, PAGE)
  const visible = [...above, ...auditShown]
  const activeIndex = visible.findIndex((c) => c.id === activeId)
  const tabStopId = activeIndex === -1 ? (visible[0]?.id ?? null) : activeId

  // A card that arrived with an action clears its pending flag.
  useEffect(() => {
    setPending((current) => {
      const done = Object.keys(current).filter((id) => [...state.cards, ...state.audit].find((c) => c.id === id)?.action)
      if (done.length === 0) return current
      const next = { ...current }
      for (const id of done) delete next[id]
      return next
    })
  }, [state.cards, state.audit])

  const focusCard = useCallback((id: string) => {
    setActiveId(id)
    requestAnimationFrame(() => refs.current.get(id)?.focus())
  }, [])

  useEffect(() => {
    if (!focusRequest) return
    // Only a new request moves focus, not later queue changes.
    const { cards, limit: shown } = latest.current
    const index = cards.findIndex((c) => c.id === focusRequest.id)
    if (index >= shown) setLimit(index + 1)
    focusCard(focusRequest.id)
  }, [focusRequest, focusCard, latest])

  const act = useCallback(
    async (card: Card, action: ActionRequest) => {
      if (source.actionsDisabledReason) return
      setPending((p) => ({ ...p, [card.id]: true }))
      setErrors(({ [card.id]: _drop, ...rest }) => rest)
      try {
        await source.applyAction(card.id, action)
      } catch (error) {
        setPending(({ [card.id]: _drop, ...rest }) => rest)
        setErrors((e) => ({ ...e, [card.id]: `Not saved: ${error instanceof Error ? error.message : 'request failed'}` }))
      }
    },
    [source],
  )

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
    const current = visible[activeIndex === -1 ? 0 : activeIndex]
    switch (event.key) {
      case 'j':
      case 'k': {
        if (visible.length === 0) return
        event.preventDefault()
        const base = activeIndex === -1 ? (event.key === 'j' ? -1 : visible.length) : activeIndex
        const next = Math.min(visible.length - 1, Math.max(0, base + (event.key === 'j' ? 1 : -1)))
        const id = visible[next]?.id
        if (id) focusCard(id)
        return
      }
      case 'a':
        if (!current || current.action || !(current.passed || current.promoted)) return
        event.preventDefault()
        void act(current, { action: 'acknowledge' })
        return
      case 't':
        if (!current || current.action || !(current.passed || current.promoted) || source.actionsDisabledReason) return
        event.preventDefault()
        setActiveId(current.id)
        setMenu({ id: current.id, menu: 'assign' })
        return
      case 'x':
        if (!current || current.action?.action === 'wrong_class' || source.actionsDisabledReason) return
        event.preventDefault()
        setActiveId(current.id)
        setMenu({ id: current.id, menu: 'wrong_class' })
        return
    }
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
        onMenuChange={(next) => setMenu(next ? { id: card.id, menu: next } : null)}
        onFocusCard={() => setActiveId(card.id)}
        onAction={(action) => void act(card, action)}
        pending={pending[card.id] === true}
        error={errors[card.id] ?? null}
        actionsDisabledReason={source.actionsDisabledReason}
        onLoadReceipt={source.fetchReceipt ? () => loadReceipt(card.id) : null}
      />
    </motion.div>
  )

  const unactioned = state.cards.filter((c) => c.action === null).length
  const alphaText = state.alpha === null ? '' : ` · α ${formatAlpha(state.alpha)}`

  return (
    <section aria-labelledby="queue-title" className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-border px-4 py-3">
        <h2 id="queue-title" className="font-display text-xl font-semibold">
          Queue
        </h2>
        <p className="text-xs text-ink-dim">
          <CountingNumber value={unactioned} className="text-ink" /> to act on ·{' '}
          <CountingNumber value={state.cards.length} className="text-ink" /> above the line
        </p>
        <p id="queue-shortcuts" className="w-full text-xs text-ink-dim">
          With the queue focused: <kbd className="font-mono">j</kbd>/<kbd className="font-mono">k</kbd> move,{' '}
          <kbd className="font-mono">a</kbd> acknowledge, <kbd className="font-mono">t</kbd> assign,{' '}
          <kbd className="font-mono">x</kbd> wrong class.
        </p>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3" data-testid="queue-scroll">
        <div
          role="group"
          aria-label="Queue cards"
          aria-describedby="queue-shortcuts"
          aria-keyshortcuts="j k a t x"
          onKeyDown={onKeyDown}
          className="flex flex-col gap-2"
        >
          {held > 0 && (
            <p className="px-1 text-xs text-ink-dim">
              {held} new {held === 1 ? 'card waits' : 'cards wait'} until you close the open menu.
            </p>
          )}
          <div role="list" aria-label="Above the line" className="flex flex-col gap-2">
            <AnimatePresence initial={false}>{above.map(renderCard)}</AnimatePresence>
          </div>
          {state.cards.length === 0 && (
            <p className="px-1 py-6 text-sm text-ink-dim">
              {state.run?.status === 'stopped' ? 'No message passed the gate in this run.' : 'No message has passed the gate yet.'}
            </p>
          )}
          {state.cards.length > limit && (
            <Button size="sm" className="self-start" onClick={() => setLimit(limit + PAGE)}>
              Show {Math.min(PAGE, state.cards.length - limit)} more of {state.cards.length - limit}
            </Button>
          )}
          <motion.div layout={animate ? 'position' : false} transition={layoutTransition} className="py-2">
            <ThresholdLine
              label={`τ${alphaText}`}
              description="Threshold line: messages above it are read by people; the summary below is not."
              viewTransition
            />
          </motion.div>
          <SummaryFold state={state} source={source} />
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
