import { AlertTriangle, Check, ChevronDown, ScanSearch } from 'lucide-react'
import { useId, useLayoutEffect, useRef, useState, type Ref } from 'react'
import type { ActionRequest, Card, DemoRole, HumaidClass, Receipt } from '@/contract'
import { OriginLabel } from '@/shared/components/OriginLabel'
import { CLASS_LABEL, HUMAID_CLASSES, formatAlpha, formatPercent } from '@/shared/lib/labels'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { inQueue, isLikelyUrgent } from '../data/store'
import { formatClock, formatEventTime, formatScore, noDetails } from '../format'
import { decodeEntities } from '@/shared/lib/entities'

const DEMO_ROLES: { role: DemoRole; label: string }[] = [
  { role: 'sar', label: 'SAR' },
  { role: 'medical', label: 'Medical' },
  { role: 'logistics', label: 'Logistics' },
]

const ROLE_LABEL: Record<DemoRole, string> = { sar: 'SAR', medical: 'Medical', logistics: 'Logistics' }

export type OpenMenu = 'assign' | 'wrong_class' | null

export interface QueueCardProps {
  card: Card
  receipt: Receipt | null
  recorded: boolean
  active: boolean
  menu: OpenMenu
  onMenuChange: (menu: OpenMenu) => void
  onFocusCard: () => void
  onAction: (action: ActionRequest) => void
  /** Takes the last action back; null when there is nothing to undo. */
  onUndo: (() => void) | null
  error: string | null
  /** A recorded run: the card has no action buttons, the queue says why. */
  actionsOff: boolean
  onLoadReceipt: (() => void) | null
  ref?: Ref<HTMLElement>
}

function statusOf(card: Card): { text: string; tone: 'urgent' | 'check' | 'done' | 'audit' } {
  const action = card.action
  if (action?.action === 'acknowledge') return { text: `Acknowledged ${formatClock(action.at)}`, tone: 'done' }
  if (action?.action === 'assign') {
    return { text: `Assigned: ${action.role ? ROLE_LABEL[action.role] : 'role'} ${formatClock(action.at)}`, tone: 'done' }
  }
  if (action?.action === 'wrong_class') {
    return { text: `Wrong class: ${action.class ? CLASS_LABEL[action.class] : 'relabelled'}`, tone: 'done' }
  }
  if (!inQueue(card)) return { text: 'Audit sample', tone: 'audit' }
  return isLikelyUrgent(card) ? { text: 'Urgent', tone: 'urgent' } : { text: 'To check', tone: 'check' }
}

const EDGE = { urgent: 'bg-emergency', check: 'bg-ink-dim', done: 'bg-input', audit: 'bg-verify' } as const

/** A message card: in the queue it is urgent or to check until actioned; below the line it is an audit sample. */
export function QueueCard({
  card,
  receipt,
  recorded,
  active,
  menu,
  onMenuChange,
  onFocusCard,
  onAction,
  onUndo,
  error,
  actionsOff,
  onLoadReceipt,
  ref,
}: QueueCardProps) {
  const id = useId()
  const [showReceipt, setShowReceipt] = useState(false)
  const [wrongClass, setWrongClass] = useState<HumaidClass>(card.class)
  const status = statusOf(card)
  const actioned = card.action !== null
  const queued = inQueue(card)
  const extraction = card.extraction

  return (
    <article
      ref={ref}
      data-card-id={card.id}
      tabIndex={active ? 0 : -1}
      aria-labelledby={`${id}-status ${id}-text`}
      onFocus={onFocusCard}
      className={cn(
        'relative overflow-hidden rounded-lg border py-3 pr-4 pl-5 text-sm',
        actioned ? 'border-border bg-canvas text-ink-dim' : 'border-border bg-surface text-ink',
        !queued && 'border-verify',
        active && 'ring-1 ring-input',
      )}
    >
      <span aria-hidden="true" className={cn('absolute inset-y-0 left-0 w-[3px]', EDGE[status.tone])} />
      <div className="flex items-start justify-between gap-3 text-xs">
        <span
          id={`${id}-status`}
          className={cn(
            'flex min-w-0 gap-1 font-semibold [&_svg]:mt-px [&_svg]:size-3.5 [&_svg]:shrink-0',
            status.tone === 'urgent' && 'text-emergency',
            status.tone === 'audit' && 'text-verify',
            status.tone === 'done' && 'text-ink-dim',
          )}
        >
          {status.tone === 'urgent' && <AlertTriangle aria-hidden="true" />}
          {status.tone === 'done' && <Check aria-hidden="true" />}
          {status.tone === 'audit' && <ScanSearch aria-hidden="true" />}
          {status.text}
        </span>
        <span className="flex shrink-0 items-center gap-2 font-mono text-ink-dim tabular-nums">
          {card.promoted && (
            <span className="rounded-[2px] bg-ink px-1.5 font-sans font-semibold text-canvas" title="Promoted by the LLM">
              LLM
            </span>
          )}
          <span>
            score <span title="How likely the message is urgent, from 0 to 1 (s0)">{formatScore(card.s0, 2)}</span>
          </span>
          <span>
            <span className="sr-only">event time </span>
            {formatEventTime(card.t)}
          </span>
        </span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <span className="rounded-sm bg-surface-raised px-2 py-0.5 text-xs font-semibold text-ink">
          {CLASS_LABEL[card.class]}
        </span>
        {extraction?.urgency && (
          <span className="rounded-sm border border-input bg-canvas px-2 py-0.5 text-xs font-semibold text-ink">
            LLM urgency: {extraction.urgency}
          </span>
        )}
        {/* Without the word it would be below the line. */}
        {card.distress_word && !card.passed && !card.promoted && (
          <span className="rounded-sm border border-input bg-canvas px-2 py-0.5 text-xs font-semibold text-ink">
            Word of distress: {card.distress_word}
          </span>
        )}
        <OriginLabel origin={card.origin} recorded={recorded} />
      </div>

      <p id={`${id}-text`} className="mt-2 leading-[1.45] break-words">
        {decodeEntities(card.text)}
      </p>

      {extraction && extraction.status === 'ok' && (
        <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-dim">
          {extraction.summary && (
            <div className="flex basis-full gap-1">
              <dt>Summary</dt>
              <dd className="text-ink">{extraction.summary}</dd>
            </div>
          )}
          {extraction.needs.length > 0 && (
            <div className="flex gap-1">
              <dt>Needs</dt>
              <dd className="text-ink">{extraction.needs.join(', ').replaceAll('_', ' ')}</dd>
            </div>
          )}
          <div className="flex gap-1">
            <dt>Location</dt>
            <dd className="text-ink">{extraction.location ?? 'uncertain'}</dd>
          </div>
          {extraction.people !== null && (
            <div className="flex gap-1">
              <dt>People</dt>
              <dd className="font-mono text-ink tabular-nums">{extraction.people}</dd>
            </div>
          )}
          {extraction.contact !== null && (
            <div className="flex gap-1">
              <dt>Contact</dt>
              <dd className="text-ink">{extraction.contact ? 'yes' : 'no'}</dd>
            </div>
          )}
          {extraction.origin === 'cache' && (
            <div className="flex gap-1" title="The model answered the same text in an earlier run">
              <dt>LLM answer</dt>
              <dd className="text-ink">cached</dd>
            </div>
          )}
        </dl>
      )}
      {extraction && extraction.status !== 'ok' && (
        <p className="mt-2 text-xs text-ink-dim">{noDetails(extraction.status)}</p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-3">
        {queued && !actioned && !actionsOff && (
          <>
            <Button size="sm" aria-keyshortcuts="a" onClick={() => onAction({ action: 'acknowledge' })}>
              Acknowledge
            </Button>
            <Button
              size="sm"
              aria-expanded={menu === 'assign'}
              aria-keyshortcuts="t"
              onClick={() => onMenuChange(menu === 'assign' ? null : 'assign')}
            >
              Assign
              <ChevronDown aria-hidden="true" />
            </Button>
          </>
        )}
        {card.action?.action !== 'wrong_class' && !actionsOff && (
          <Button
            size="sm"
            aria-expanded={menu === 'wrong_class'}
            aria-keyshortcuts="x"
            onClick={() => onMenuChange(menu === 'wrong_class' ? null : 'wrong_class')}
          >
            Wrong class
            <ChevronDown aria-hidden="true" />
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          // Alone in its row, its label lines up with the text above.
          className={cn(actionsOff && '-ml-3')}
          aria-expanded={showReceipt}
          aria-controls={`${id}-receipt`}
          onClick={() => {
            if (!showReceipt && !receipt) onLoadReceipt?.()
            setShowReceipt(!showReceipt)
          }}
        >
          Receipt
          <ChevronDown aria-hidden="true" className={cn('transition-transform duration-[var(--dur-micro)]', showReceipt && 'rotate-180')} />
        </Button>
        {onUndo && <UndoButton onUndo={onUndo} />}
      </div>
      {error && <p className="mt-1 text-xs text-ink">{error}</p>}

      {menu === 'assign' && (
        <fieldset className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-3 border-t border-border pt-3">
          <legend className="float-left mr-1 text-xs text-ink-dim">Assign to (demo roles)</legend>
          {DEMO_ROLES.map(({ role, label }) => (
            <Button
              key={role}
              size="sm"
              autoFocus={role === 'sar'}
              // The focus scrolls the roles that wrap below it into view too.
              className="scroll-mb-20"
              onClick={() => {
                onAction({ action: 'assign', role })
                onMenuChange(null)
              }}
            >
              {label}
            </Button>
          ))}
        </fieldset>
      )}
      {menu === 'wrong_class' && (
        <form
          className="mt-3 flex flex-wrap items-end gap-x-2 gap-y-3 border-t border-border pt-3"
          onSubmit={(event) => {
            event.preventDefault()
            onAction({ action: 'wrong_class', class: wrongClass })
            onMenuChange(null)
          }}
        >
          <label className="flex flex-col gap-1 text-xs text-ink-dim">
            Correct class (saved as an audit label)
            <select
              autoFocus
              name="wrong-class"
              autoComplete="off"
              value={wrongClass}
              onChange={(event) => setWrongClass(event.target.value as HumaidClass)}
              className="h-9 max-w-full scroll-mb-20 rounded-md border border-input bg-canvas px-2 text-base text-ink sm:text-sm pointer-coarse:min-h-11 pointer-coarse:text-base"
            >
              {HUMAID_CLASSES.map((value) => (
                <option key={value} value={value}>
                  {CLASS_LABEL[value]}
                </option>
              ))}
            </select>
          </label>
          <Button size="sm" type="submit">
            Save label
          </Button>
        </form>
      )}

      {showReceipt && (
        <div id={`${id}-receipt`} className="mt-3 border-t border-border pt-3">
          <h4 className="mb-2 text-xs font-semibold text-ink-dim">Decision receipt</h4>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
            <ReceiptRow label="s0 (combined)" value={formatScore(receipt?.s0 ?? card.s0, 4)} />
            <ReceiptRow label="s1 (request)" value={formatScore(receipt?.s1 ?? card.s1, 4)} />
            {/* The g of the decision, at its α; card.g follows the dial. */}
            <ReceiptRow label="g" value={formatScore(receipt?.g ?? card.g, 4)} />
            {receipt ? (
              <>
                <ReceiptRow label="α at decision" value={formatAlpha(receipt.alpha)} />
                <ReceiptRow label="τ0" value={receipt.tau0 === null ? 'inactive' : formatScore(receipt.tau0, 4)} />
                <ReceiptRow label="τ1" value={receipt.tau1 === null ? 'inactive' : formatScore(receipt.tau1, 4)} />
                <ReceiptRow label="Passed" value={receipt.passed ? 'yes' : 'no'} />
                <ReceiptRow label="Model" value={`${receipt.model_id} (${receipt.model_version})`} />
                <ReceiptRow label="Calibration" value={receipt.calibration_version} />
                <ReceiptRow label="Decided" value={formatClock(receipt.decided_at)} />
                <ReceiptRow label="Latency" value={`${receipt.latency_ms.toFixed(1)} ms`} />
                <ReceiptRow label="Audit" value={`${formatPercent(receipt.audit_rate, 0)}, seed ${receipt.audit_seed}`} />
              </>
            ) : (
              <div className="col-span-2">
                <dt className="sr-only">Full receipt</dt>
                <dd className="text-ink-dim">
                  {onLoadReceipt ? 'Loading the full receipt…' : 'The full receipt arrived before this view connected.'}
                </dd>
              </div>
            )}
          </dl>
        </div>
      )}
    </article>
  )
}

/** At the far end of the row, away from the button that was just pressed: a double click must not undo. */
function UndoButton({ onUndo }: { onUndo: () => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const button = ref.current
    return () => {
      // The time to undo is over, or undone: the card keeps the focus this button had.
      if (button && button === document.activeElement) button.closest('article')?.focus()
    }
  }, [])
  return (
    <Button ref={ref} size="sm" className="ml-auto" aria-keyshortcuts="u" onClick={onUndo}>
      Undo
    </Button>
  )
}

function ReceiptRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-ink-dim">{label}</dt>
      <dd className="font-mono text-ink tabular-nums break-all">{value}</dd>
    </>
  )
}
