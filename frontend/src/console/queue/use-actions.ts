/*
  Dispatcher actions with a way back. The API cannot take an action back, so "Undo" works before
  the request leaves: an action shows on its card at once, waits UNDO_MS and is then sent.
  Leaving the run or the page sends what still waits, and so does another tab or app coming to
  the front: from there the browser can close the page without another event. A change of α sends
  it first: the server keeps a card in the queue at any α, but only once it has the card's action.
*/
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ActionApplied, ActionRequest, Card } from '@/contract'
import { appliedAction, type RunSource } from '../data/source'
import type { ConsoleState } from '../data/store'

export const UNDO_MS = 5_000

export interface QueueActions {
  act: (card: Card, request: ActionRequest) => void
  undo: (id: string) => void
  /** Cards whose last action can still be undone. */
  waiting: ReadonlySet<string>
  /** Why a card's action was not saved, by card id. */
  errors: Readonly<Record<string, string>>
}

const without = <T,>(record: Record<string, T>, id: string): Record<string, T> => {
  const { [id]: _dropped, ...rest } = record
  return rest
}

/** The run with this dispatcher's actions on its cards, and what the queue needs to act. */
export function useActions(
  run: ConsoleState,
  source: RunSource,
): { state: ConsoleState; actions: QueueActions; sendAll: () => Promise<unknown> } {
  const [given, setGiven] = useState<Record<string, { action: ActionApplied; waiting: boolean }>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})
  const unsent = useRef(new Map<string, { send: () => Promise<void>; timer: ReturnType<typeof setTimeout> }>())

  const act = useCallback(
    (card: Card, request: ActionRequest) => {
      if (source.actionsDisabledReason) return
      const { id } = card
      // A second action settles the first one.
      void unsent.current.get(id)?.send()
      const action = appliedAction(id, request)
      const send = () => {
        clearTimeout(timer)
        unsent.current.delete(id)
        setGiven((all) => ({ ...all, [id]: { action, waiting: false } }))
        return source.applyAction(id, request).catch((error: unknown) => {
          setGiven((all) => (all[id]?.action === action ? without(all, id) : all))
          setErrors((all) => ({ ...all, [id]: `Not saved: ${error instanceof Error ? error.message : 'request failed'}` }))
        })
      }
      const timer = setTimeout(send, UNDO_MS)
      unsent.current.set(id, { send, timer })
      setErrors((all) => without(all, id))
      setGiven((all) => ({ ...all, [id]: { action, waiting: true } }))
    },
    [source],
  )

  const undo = useCallback((id: string) => {
    clearTimeout(unsent.current.get(id)?.timer)
    unsent.current.delete(id)
    setGiven((all) => without(all, id))
  }, [])

  /** Sends what still waits. Resolves when the server has answered. */
  const sendAll = useCallback(() => Promise.all(Array.from(unsent.current.values(), ({ send }) => send())), [])

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void sendAll()
    }
    window.addEventListener('pagehide', sendAll)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      window.removeEventListener('pagehide', sendAll)
      document.removeEventListener('visibilitychange', onVisibility)
      void sendAll()
    }
  }, [sendAll])

  const state = useMemo(() => {
    if (Object.keys(given).length === 0) return run
    const show = (card: Card): Card => {
      const own = given[card.id]?.action
      // Once the stream brings the same action, its copy counts: it has the server's time.
      return own && own.action !== card.action?.action ? { ...card, action: own } : card
    }
    return { ...run, cards: run.cards.map(show), audit: run.audit.map(show) }
  }, [run, given])

  const waiting = useMemo(() => new Set(Object.keys(given).filter((id) => given[id]?.waiting)), [given])
  return { state, actions: { act, undo, waiting, errors }, sendAll }
}
