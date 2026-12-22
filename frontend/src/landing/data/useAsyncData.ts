import { startTransition, useEffect, useRef, useState } from 'react'

export type AsyncData<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error' }

const results: Promise<void>[] = []

/** Resolves once every result asked for so far is on the page, or its error is. */
export const allDrawn = () => Promise.all(results)

/**
 * Runs a loader once on mount. The loaders read committed files, so there is nothing to refetch.
 * The result is a transition: a chart or a table is drawn in slices and never holds up a tap.
 */
export function useAsyncData<T>(load: () => Promise<T>): AsyncData<T> {
  const [state, setState] = useState<AsyncData<T>>({ status: 'loading' })
  const onDrawn = useRef(() => {})
  useEffect(() => {
    let cancelled = false
    results.push(new Promise((resolve) => (onDrawn.current = resolve)))
    load()
      .then((value) => {
        if (!cancelled) startTransition(() => setState({ status: 'ready', value }))
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' })
      })
    return () => {
      cancelled = true
      onDrawn.current()
    }
    // The loader is a module-level function; running it again on identity changes is not wanted.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  // Not once the file is in: React draws each transition by itself, in no fixed order.
  useEffect(() => {
    if (state.status !== 'loading') onDrawn.current()
  }, [state])
  return state
}
