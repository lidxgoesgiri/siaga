import { useEffect, useState } from 'react'
import type { HeroSample } from '@/contract'
import type { Sourced } from './provenance'
import { loadHeroSample } from './sources'

export type HeroState =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'ready'; source: Sourced<HeroSample> }

/** Loads the hero sample once for the whole landing page. */
export function useHeroSample(): HeroState {
  const [state, setState] = useState<HeroState>({ status: 'loading' })
  useEffect(() => {
    const controller = new AbortController()
    loadHeroSample(controller.signal)
      .then((source) => setState(source ? { status: 'ready', source } : { status: 'missing' }))
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'missing' })
      })
    return () => controller.abort()
  }, [])
  return state
}
