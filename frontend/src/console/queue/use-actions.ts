/*
  Dispatcher actions with a way back, on cards and on the agent's drafts. The API cannot take an
  action back, so "Undo" works before the request leaves: an action shows at once, waits UNDO_MS
  and is then sent.
  Leaving the run or the page sends what still waits, and so does another tab or app coming to
  the front: from there the browser can close the page without another event. A change of α sends
  it first: the server keeps a card in the queue at any α, but only once it has the card's action.
*/
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { ActionApplied, ActionRequest, Card, Draft, DraftDecision } from '@/contract'
import { useLatest } from '@/shared/hooks/use-latest'
import { appliedAction, decidedDraft, type RunSource } from '../data/source'
import { citedIds, isSettled, type ConsoleState } from '../data/store'

export const UNDO_MS = 5_000

export interface QueueActions {
  act: (card: Card, request: ActionRequest) => void
  /** Approves or dismisses a draft. An approval shows on the cards it assigns too. */
  decide: (draft: Draft, decision: DraftDecision) => void
  undo: (id: string) => void
  /** Cards and drafts whose last action can still be undone, by id. */
  waiting: ReadonlySet<string>
  /** Why an action was not saved, by the id of its card or draft. */
  errors: Readonly<Record<string, string>>
}

/**
 * What this dispatcher did, as the screen shows it, by the id of its card or draft. `follows` is the id of
 * the last action that the stream had brought for the card when this one was sent.
 */
type Given<T> = Record<string, { shown: T; waiting: boolean; follows?: string }>

/** A decided draft, and what it does to the cards of the reports it cites. */
type Decided = { draft: Draft; assigned: ActionApplied[] }

const without = <T,>(record: Record<string, T>, id: string): Record<string, T> => {
  const { [id]: _dropped, ...rest } = record
  return rest
}

/** The run with this dispatcher's actions on its cards, and what the queue needs to act. */
export function useActions(
  run: ConsoleState,
  source: RunSource,
): { state: ConsoleState; actions: QueueActions; sendAll: () => Promise<unknown> } {
  const [acted, setActed] = useState<Given<ActionApplied>>({})
  const [decided, setDecided] = useState<Given<Decided>>({})
  const [failed, setFailed] = useState<Record<string, string>>({})
  const unsent = useRef(new Map<string, { send: () => Promise<void>; timer: ReturnType<typeof setTimeout> }>())
  const latest = useLatest(run)

  const later = useCallback(
    <T,>(id: string, shown: T, setGiven: Dispatch<SetStateAction<Given<T>>>, save: () => Promise<void>) => {
      // A second action settles the first one.
      void unsent.current.get(id)?.send()
      const send = () => {
        clearTimeout(timer)
        unsent.current.delete(id)
        const follows = [...latest.current.cards, ...latest.current.audit].find((card) => card.id === id)?.action?.id
        setGiven((all) => ({ ...all, [id]: { shown, waiting: false, follows } }))
        return save().catch((error: unknown) => {
          setGiven((all) => (all[id]?.shown === shown ? without(all, id) : all))
          setFailed((all) => ({ ...all, [id]: `Not saved: ${error instanceof Error ? error.message : 'request failed'}` }))
        })
      }
      const timer = setTimeout(send, UNDO_MS)
      unsent.current.set(id, { send, timer })
      setFailed((all) => without(all, id))
      setGiven((all) => ({ ...all, [id]: { shown, waiting: true } }))
    },
    [latest],
  )

  const act = useCallback(
    ({ id }: Card, request: ActionRequest) => {
      if (source.actionsDisabledReason) return
      later(id, appliedAction(id, request), setActed, () => source.applyAction(id, request))
    },
    [source, later],
  )

  const undo = useCallback((id: string) => {
    clearTimeout(unsent.current.get(id)?.timer)
    unsent.current.delete(id)
    setActed((all) => without(all, id))
    setDecided((all) => without(all, id))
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
    if (Object.keys(acted).length + Object.keys(decided).length === 0) return run
    // Once the stream brings an action or decision that follows, that counts: it is the server's copy of
    // the one sent from here, or what somebody did after it.
    const own = run.drafts.flatMap((draft) => (draft.status === 'ready' ? (decided[draft.id]?.shown ?? []) : []))
    const drafts = new Map(own.map(({ draft }) => [draft.id, draft]))
    const assigned = new Map(own.flatMap((decision) => decision.assigned.map((action) => [action.message_id, action])))
    const show = (card: Card): Card => {
      const given = acted[card.id]
      const last = given && (given.waiting || given.follows === card.action?.id) ? given.shown : card.action
      const action = isSettled(last) ? last : (assigned.get(card.id) ?? last)
      return action === card.action ? card : { ...card, action }
    }
    return {
      ...run,
      cards: run.cards.map(show),
      audit: run.audit.map(show),
      drafts: run.drafts.map((draft) => drafts.get(draft.id) ?? draft),
    }
  }, [run, acted, decided])

  const decide = useCallback(
    (draft: Draft, decision: DraftDecision) => {
      if (source.actionsDisabledReason) return
      const settled = new Set([...state.cards, ...state.audit].filter((card) => isSettled(card.action)).map((card) => card.id))
      const open = decision.decision === 'approve' ? citedIds(draft).filter((id) => !settled.has(id)) : []
      const shown: Decided = {
        draft: decidedDraft(draft, decision, open.length),
        assigned: decision.decision === 'approve' ? open.map((id) => appliedAction(id, { action: 'assign', role: decision.role })) : [],
      }
      later(draft.id, shown, setDecided, () => source.decideDraft(draft.id, decision))
    },
    [source, state, later],
  )

  // Once a draft has its answer, from whoever it came, there is nothing left to save.
  const errors = useMemo(() => {
    const answered = new Set(run.drafts.filter((draft) => draft.status !== 'ready').map((draft) => draft.id))
    return Object.fromEntries(Object.entries(failed).filter(([id]) => !answered.has(id)))
  }, [run.drafts, failed])

  const waiting = useMemo(() => {
    const given: Given<unknown> = { ...acted, ...decided }
    return new Set(Object.keys(given).filter((id) => given[id]?.waiting))
  }, [acted, decided])
  return { state, actions: { act, decide, undo, waiting, errors }, sendAll }
}
