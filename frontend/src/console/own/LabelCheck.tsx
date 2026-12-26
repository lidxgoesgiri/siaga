import { useId } from 'react'
import { decodeEntities } from '@/shared/lib/entities'
import type { OwnMessages, RunSource } from '../data/source'
import type { ConsoleState } from '../data/store'
import { plural } from '../format'
import { mostMissed } from './most-missed'

const were = (n: number) => (n === 1 ? 'was' : 'were')
const are = (n: number) => (n === 1 ? 'is' : 'are')

/**
 * A desk trusts a line it has seen on messages of its own. When the visitor's list says which ones
 * were urgent, this counts how many of them the line set aside, names them, and says how far down
 * the queue the others are.
 */
export function LabelCheck({ state, source, own }: { state: ConsoleState; source: RunSource; own: OwnMessages }) {
  const id = useId()
  const marked = own.list.filter((message) => message.urgent)
  const n = marked.length
  if (n === 0) return null

  const urgent = new Map(own.list.map((message) => [message.id, message.urgent]))
  // Messages that came in later carry no mark, so neither count includes them.
  const queue = state.cards.map((card) => card.id).filter((message) => urgent.has(message))
  const queued = new Set(queue)
  const missed = marked.filter((message) => !queued.has(message.id))
  const held = n - missed.length
  // Nine in ten of them, rounded up.
  const need = n - Math.floor(n / 10)
  const goal = n === 1 ? 'it' : need === n ? 'them all' : `${need} of them (90%)`
  /** How many messages hold that many of the marked ones in this order; 0 when it has fewer. */
  const readTo = (order: string[]) => order.indexOf(order.filter((message) => urgent.get(message))[need - 1] ?? '') + 1
  // A person may try every α before settling on one, so the bound holds for all of them at once.
  const bound = mostMissed(missed.length, n, 0.05 / source.info.alphaOptions.length)
  const sorting = state.decided < own.imported

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-2">
      <h2 id={`${id}-title`} className="font-display text-xl font-semibold">
        Did the line miss any?
      </h2>
      <p aria-live="polite" className="text-sm text-ink">
        {`${n} of ${plural(own.list.length, 'message')} ${are(n)} marked as urgent. `}
        {sorting
          ? 'The comparison follows once every message is sorted.'
          : missed.length === 0
            ? `${n === 1 ? 'It is' : 'All of them are'} in the queue.`
            : `${held || 'None'} ${are(held)} in the queue, ${missed.length} ${were(missed.length)} set aside:`}
      </p>
      {!sorting && (
        <>
          {missed.length > 0 && (
            <ul aria-label="Urgent messages set aside" className="flex flex-col gap-2">
              {missed.map((message) => (
                <li key={message.id} className="rounded-md border border-border bg-canvas px-3 py-2 text-sm break-words">
                  {decodeEntities(message.text)}
                </li>
              ))}
            </ul>
          )}
          {readTo(queue) > 0 && (
            <p className="text-sm text-ink">
              To meet {goal}, read {plural(readTo(queue), 'message')} from the top; in the order they came,{' '}
              {readTo(own.list.map((message) => message.id))}.
            </p>
          )}
          <p className="text-xs text-ink-dim">
            With 95% confidence at most {Math.ceil(bound * 100)}% of urgent messages like these are set aside, whichever α you settle
            on.
          </p>
        </>
      )}
    </section>
  )
}
