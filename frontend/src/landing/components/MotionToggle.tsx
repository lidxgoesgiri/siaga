import { Pause, Play } from 'lucide-react'
import { useMotionPreference } from '@/shared/motion/motion-preference'

/**
 * The global "Pause motion" switch. It stops every automatic motion on the page (hero, glyph
 * background, moving strip, charts) and is remembered in localStorage by the shared provider.
 */
export function MotionToggle() {
  const { paused, setPaused, reducedMotion } = useMotionPreference()
  if (reducedMotion) {
    return <span className="hidden text-sm text-ink-dim sm:inline">Reduced motion is on</span>
  }
  return (
    <button
      type="button"
      aria-pressed={paused}
      onClick={() => setPaused(!paused)}
      className="inline-flex h-9 items-center gap-2 rounded-md border border-input px-3 text-sm font-semibold text-ink transition-colors duration-(--dur-micro) hover:bg-surface-raised"
    >
      {paused ? <Play aria-hidden="true" className="size-4" /> : <Pause aria-hidden="true" className="size-4" />}
      <span>{paused ? 'Play motion' : 'Pause motion'}</span>
    </button>
  )
}
