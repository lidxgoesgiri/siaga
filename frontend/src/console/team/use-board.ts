/*
  What stands assigned to a team, asked for every few seconds: a phone in the field loses its
  connection too often for a stream, and a question asked twice costs nothing.
*/
import { useEffect, useReducer, useState } from 'react'
import type { TeamBoard } from '@/contract'
import { ApiRequestError, api } from '../data/api'

export const ASK_EVERY_MS = 5_000

export function useBoard(key: string) {
  /** What the server said last; it stays when the connection fails. */
  const [page, setPage] = useState<TeamBoard | null>(null)
  /** closed: no page is behind the key. offline: the server did not answer, so the page may be out of date. */
  const [trouble, setTrouble] = useState<'closed' | 'offline' | null>(null)
  const [round, askAgain] = useReducer((n: number) => n + 1, 0)

  useEffect(() => {
    const over = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async () => {
      try {
        const next = await api.teamBoard(key, over.signal)
        if (over.signal.aborted) return
        setPage(next)
        setTrouble(null)
        // An ended run brings nothing new, and each question would keep its database awake.
        if (!next.open) return
      } catch (error) {
        if (over.signal.aborted) return
        const closed = error instanceof ApiRequestError && [400, 404].includes(error.status)
        setTrouble(closed ? 'closed' : 'offline')
        if (closed) return
      }
      timer = setTimeout(ask, ASK_EVERY_MS)
    }
    void ask()
    return () => {
      over.abort()
      clearTimeout(timer)
    }
  }, [key, round])

  // A phone stops the timers of a page in the background.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') askAgain()
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  return { page, setPage, trouble, askAgain }
}
