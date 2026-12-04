import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

export interface MotionPreference {
  /** The operating system asks for reduced motion. Follows changes while the page is open. */
  reducedMotion: boolean
  /** Automatic motion may run: reduced motion is not requested. */
  animate: boolean
}

const MotionPreferenceContext = createContext<MotionPreference | null>(null)

function subscribeToReducedMotion(onChange: () => void): () => void {
  const query = window.matchMedia(REDUCED_MOTION_QUERY)
  query.addEventListener('change', onChange)
  return () => query.removeEventListener('change', onChange)
}

function prefersReducedMotion(): boolean {
  return window.matchMedia(REDUCED_MOTION_QUERY).matches
}

export function MotionPreferenceProvider({ children }: { children: ReactNode }) {
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion)
  const value = useMemo<MotionPreference>(() => ({ reducedMotion, animate: !reducedMotion }), [reducedMotion])
  return <MotionPreferenceContext value={value}>{children}</MotionPreferenceContext>
}

/** The reduced-motion preference, for anything that moves on its own. */
// oxlint-disable-next-line react/only-export-components -- the hook stays beside its provider; editing this file reloads the page instead of hot-updating it
export function useMotionPreference(): MotionPreference {
  const preference = useContext(MotionPreferenceContext)
  if (preference === null) {
    throw new Error('useMotionPreference must be used inside <MotionPreferenceProvider>.')
  }
  return preference
}
