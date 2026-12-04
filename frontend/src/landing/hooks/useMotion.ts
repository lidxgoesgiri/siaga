import { useMotionPreference, type MotionPreference } from '@/shared/motion/motion-preference'

const STILL: MotionPreference = {
  reducedMotion: true,
  paused: false,
  setPaused: () => {},
  animate: false,
}

/**
 * useMotionPreference(), except that outside <MotionPreferenceProvider> (a test that renders
 * the routes on their own) the landing page renders still instead of throwing. In the app the
 * provider wraps everything in src/main.tsx, so this is the shared preference.
 */
export function useMotion(): MotionPreference {
  try {
    // Called on every render, in the same order; the try only turns the missing-provider error into a still page.
    // oxlint-disable-next-line react-hooks/rules-of-hooks
    return useMotionPreference()
  } catch {
    return STILL
  }
}
