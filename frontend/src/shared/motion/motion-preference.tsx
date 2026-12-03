import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'

/** localStorage key that keeps the global "Pause motion" choice across visits. */
export const MOTION_PAUSED_STORAGE_KEY = 'siaga:motion-paused'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

export interface MotionPreference {
  /** The operating system asks for reduced motion. Follows changes while the page is open. */
  reducedMotion: boolean
  /** The visitor paused automatic motion with the global toggle. */
  paused: boolean
  setPaused: (paused: boolean) => void
  /** Automatic motion may run: reduced motion is not requested and motion is not paused. */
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

function readPaused(): boolean {
  try {
    return window.localStorage.getItem(MOTION_PAUSED_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function storePaused(paused: boolean): void {
  try {
    window.localStorage.setItem(MOTION_PAUSED_STORAGE_KEY, String(paused))
  } catch {
    // Storage can be unavailable (blocked or full). The choice then lasts for this visit only.
  }
}

export function MotionPreferenceProvider({ children }: { children: ReactNode }) {
  const reducedMotion = useSyncExternalStore(subscribeToReducedMotion, prefersReducedMotion)
  const [paused, setPausedState] = useState(readPaused)

  const setPaused = useCallback((next: boolean) => {
    setPausedState(next)
    storePaused(next)
  }, [])

  const value = useMemo<MotionPreference>(
    () => ({ reducedMotion, paused, setPaused, animate: !reducedMotion && !paused }),
    [reducedMotion, paused, setPaused],
  )

  return <MotionPreferenceContext value={value}>{children}</MotionPreferenceContext>
}

/** Reduced-motion and pause state for anything that moves on its own. */
// oxlint-disable-next-line react/only-export-components -- the hook stays beside its provider; editing this file reloads the page instead of hot-updating it
export function useMotionPreference(): MotionPreference {
  const preference = useContext(MotionPreferenceContext)
  if (preference === null) {
    throw new Error('useMotionPreference must be used inside <MotionPreferenceProvider>.')
  }
  return preference
}
