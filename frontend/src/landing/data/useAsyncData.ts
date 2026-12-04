import { useEffect, useState } from 'react'

export type AsyncData<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'error' }

/** Runs a loader once on mount. The loaders read committed files, so there is nothing to refetch. */
export function useAsyncData<T>(load: () => Promise<T>): AsyncData<T> {
  const [state, setState] = useState<AsyncData<T>>({ status: 'loading' })
  useEffect(() => {
    let cancelled = false
    load()
      .then((value) => {
        if (!cancelled) setState({ status: 'ready', value })
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' })
      })
    return () => {
      cancelled = true
    }
    // The loader is a module-level function; running it again on identity changes is not wanted.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  return state
}
