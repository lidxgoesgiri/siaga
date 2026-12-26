import { useState } from 'react'

/** Runs a control's request and keeps the words of its last failure. */
export function useActionError() {
  const [error, setError] = useState<string | null>(null)
  const run = async (task: () => Promise<void>) => {
    setError(null)
    try {
      await task()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The request failed.')
    }
  }
  return { error, run }
}
