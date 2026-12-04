import { RefreshCw } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { DURATION_MS, EASE, exitDuration } from '@/shared/motion/tokens'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import type { ConnectionStatus } from '../data/source'

/** "Reconnecting" slides down from the top while the stream is down. Neutral, never red. */
export function ReconnectBanner({ connection }: { connection: ConnectionStatus }) {
  const { animate } = useMotionPreference()
  const show = connection === 'reconnecting'
  return (
    <div role="status" className="pointer-events-none absolute inset-x-0 top-0 z-30 flex justify-center px-4 pt-2">
      <AnimatePresence>
        {show && (
          <motion.p
            initial={animate ? { y: -48, opacity: 0 } : false}
            animate={{ y: 0, opacity: 1 }}
            exit={animate ? { y: -48, opacity: 0, transition: { duration: exitDuration(DURATION_MS.ui) / 1000 } } : { opacity: 0, transition: { duration: 0 } }}
            transition={{ duration: DURATION_MS.ui / 1000, ease: EASE.out }}
            className="flex h-10 items-center gap-2 rounded-lg border border-border bg-surface-raised px-4 text-sm text-ink"
          >
            <RefreshCw aria-hidden="true" className="size-4" />
            Reconnecting. The stream resumes where it stopped.
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  )
}
