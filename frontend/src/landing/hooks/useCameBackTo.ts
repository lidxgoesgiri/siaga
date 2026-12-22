import { useEffect, useState } from 'react'
import { useNavigationType } from 'react-router'

const [load] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
let visited = load?.type === 'reload' || load?.type === 'back_forward'

/**
 * The hash in the address ('' for none) of a visitor who comes back by a reload, Back or Forward,
 * and null for anyone else. The router returns them to the place they left, which may be far from
 * the section the hash names.
 */
export function useCameBackTo(): string | null {
  const type = useNavigationType()
  const [cameBackTo] = useState(() => (visited && type === 'POP' ? window.location.hash : null))
  useEffect(() => {
    visited = true
  }, [])
  return cameBackTo
}
