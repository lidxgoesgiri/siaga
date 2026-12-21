import './console.css'
import { MotionConfig } from 'motion/react'
import { useEffect } from 'react'
import { Link, useSearchParams } from 'react-router'
import { OriginLabel } from '@/shared/components/OriginLabel'
import { SiagaLogo } from '@/shared/components/SiagaLogo'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { BootScreen } from './session/BootScreen'
import { MOCK_AVAILABLE, useConsoleSession } from './session/use-console-session'
import { RunView } from './layout/RunView'

function readRequested(value: string | null): 'live' | 'mock' | 'recorded' {
  if (value === 'recorded') return 'recorded'
  if (value === 'mock' && MOCK_AVAILABLE) return 'mock'
  return 'live'
}

/** The operations console at /console. ?event=<id> preselects an event; the replay waits for "Start replay". */
export default function ConsolePage() {
  const [params] = useSearchParams()
  const requested = readRequested(params.get('source'))
  const rate = Number(params.get('rate')) || undefined
  const { phase, start, watchRecorded, reset, retry } = useConsoleSession({ requested, rate })
  const { animate } = useMotionPreference()

  useEffect(() => {
    document.title = 'Console · Siaga'
  }, [])

  const source = phase.kind === 'running' ? phase.source : null

  return (
    <MotionConfig reducedMotion={animate ? 'never' : 'always'}>
      <div className="flex h-dvh flex-col overflow-hidden">
        <header className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-border px-4 py-2">
          <Link
            to="/"
            aria-label="Siaga home"
            className="inline-flex min-h-9 items-center hover:opacity-85 pointer-coarse:min-h-11"
          >
            <SiagaLogo size="sm" />
          </Link>
          <span aria-hidden="true" className="h-4 w-px bg-border" />
          <h1 className="font-display text-lg font-semibold text-ink-dim">Operations console</h1>
          {source && (
            <p className="ml-auto flex items-center gap-2 text-xs text-ink-dim">
              {source.kind === 'live' && (
                <>
                  Live run <OriginLabel origin="live" />
                </>
              )}
              {source.kind === 'recorded' && (
                <>
                  Recorded run <OriginLabel origin="fallback" recorded />
                </>
              )}
              {source.kind === 'mock' && (
                <>
                  Mock run from fixtures <OriginLabel origin="replay" />
                </>
              )}
            </p>
          )}
        </header>
        <main className="flex min-h-0 flex-1 flex-col">
          {source ? (
            <RunView key={source.info.runId + source.kind} source={source} onNewRun={reset} />
          ) : (
            phase.kind !== 'running' && (
              <BootScreen
                phase={phase}
                initialEvent={params.get('event')}
                onStart={(eventId, speed) => void start(eventId, speed)}
                onWatchRecorded={() => void watchRecorded()}
                onRetry={retry}
              />
            )
          )}
        </main>
      </div>
    </MotionConfig>
  )
}
