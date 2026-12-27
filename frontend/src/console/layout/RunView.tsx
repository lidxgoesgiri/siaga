import { useInstantLayoutTransition } from 'motion/react'
import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { useMediaQuery } from '@/shared/hooks/use-media-query'
import { useThrottledValue } from '@/shared/hooks/use-throttled-value'
import { cn } from '@/shared/lib/utils'
import { COUNTER_MAX_HZ } from '@/shared/motion/tokens'
import { ControlsPanel } from '../controls/ControlsPanel'
import type { RunSource } from '../data/source'
import { isLikelyUrgent } from '../data/store'
import { useRun } from '../data/use-run'
import { LiveAnnouncer } from '../feedback/LiveAnnouncer'
import { ReconnectBanner } from '../feedback/ReconnectBanner'
import { MapPanel } from '../map/MapPanel'
import { QueuePanel } from '../queue/QueuePanel'
import { useActions } from '../queue/use-actions'
import { tourSteps } from '../tour/steps'
import { Tour } from '../tour/Tour'

type Tab = 'queue' | 'map' | 'controls'
const TABS: { id: Tab; label: string }[] = [
  { id: 'queue', label: 'Queue' },
  { id: 'map', label: 'Map' },
  { id: 'controls', label: 'Controls' },
]

export interface RunViewProps {
  source: RunSource
  onNewRun: () => void
}

/**
 * A running replay. Three columns from 1024 px (queue, map, controls); from 768 px the controls
 * stack over the map; below 768 px the three are tabs.
 */
export function RunView({ source, onNewRun }: RunViewProps) {
  const { state: run, connection } = useRun(source)
  const { state, actions, sendAll } = useActions(run, source)
  const wide = useMediaQuery('(min-width: 768px)')
  const [tab, setTab] = useState<Tab>('queue')
  const [focusRequest, setFocusRequest] = useState<{ id: string; nonce: number } | null>(null)
  /** The step of the guided tour; null when there is none, or when it has ended. */
  const [tourAt, setTourAt] = useState(source.tour ? 0 : null)
  const skipLayoutAnimation = useInstantLayoutTransition()

  const openTab = (id: Tab) => {
    // Else Motion moves the cards of a closing queue to the corner of the screen, and a quick way
    // back finds them there.
    if (id !== tab) skipLayoutAnimation()
    setTab(id)
  }

  const showCard = (id: string) => {
    openTab('queue')
    setFocusRequest((previous) => ({ id, nonce: (previous?.nonce ?? 0) + 1 }))
  }

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (step === undefined) return
    event.preventDefault()
    const next = TABS[(index + step + TABS.length) % TABS.length]
    if (!next) return
    openTab(next.id)
    document.getElementById(`console-tab-${next.id}`)?.focus()
  }

  const tour = source.tour ? tourSteps(source.info, source.tour) : []
  const step = tourAt === null ? undefined : tour[tourAt]
  const goToStep = (at: number) => {
    const next = tour[at]
    if (!next) return
    if (next.draft) source.skipTo?.(next.draft.at)
    openTab(next.place === 'dial' ? 'controls' : 'queue')
    setTourAt(at)
  }
  const endTour = () => {
    setTourAt(null)
    document.getElementById('console-main')?.focus()
  }
  // What the tour still has to show would never come.
  const stop: RunSource['stop'] = async () => {
    setTourAt(null)
    await source.stop()
  }

  const setAlpha: RunSource['setAlpha'] = async (alpha) => {
    await sendAll()
    await source.setAlpha(alpha)
  }
  const { sealedLog: readLog } = source
  const sealedLog: RunSource['sealedLog'] =
    readLog &&
    (async () => {
      await sendAll()
      return readLog()
    })

  // One pair of numbers for the tab and the queue header, so the two never differ.
  const counted = useThrottledValue(state.cards, 1000 / COUNTER_MAX_HZ)
  const counts = { urgent: counted.filter((c) => c.action === null && isLikelyUrgent(c)).length, queued: counted.length }

  const panel = (id: Tab, className: string, children: ReactNode) => (
    <div
      id={`console-panel-${id}`}
      role={wide ? undefined : 'tabpanel'}
      aria-labelledby={wide ? undefined : `console-tab-${id}`}
      hidden={!wide && tab !== id}
      // Relative, so that what is hidden for screen readers inside a panel scrolls with it, not with the page.
      className={cn('relative flex min-h-0 flex-col', className)}
    >
      {children}
    </div>
  )

  return (
    <div data-tour={step?.place} className="relative flex min-h-0 flex-1 flex-col">
      <ReconnectBanner connection={connection} />
      {step && tourAt !== null && <Tour steps={tour} at={tourAt} onGo={goToStep} onEnd={endTour} onNewRun={onNewRun} />}
      <LiveAnnouncer arrivals={state.arrivals} drafts={state.drafts.filter((d) => d.author !== null).length} />
      {!wide && (
        <div role="tablist" aria-label="Console sections" className="grid grid-cols-3 border-b border-border">
          {TABS.map((t, index) => (
            <button
              key={t.id}
              id={`console-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              aria-controls={`console-panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => openTab(t.id)}
              onKeyDown={(event) => onTabKey(event, index)}
              className={cn(
                'relative min-h-11 text-sm font-semibold',
                tab === t.id ? 'text-ink' : 'text-ink-dim',
              )}
            >
              {t.label}
              {t.id === 'queue' && counts.urgent > 0 && (
                <span className="ml-1.5 font-mono text-xs text-emergency tabular-nums">
                  {counts.urgent.toLocaleString('en-US')}
                  <span className="sr-only"> urgent to act on</span>
                </span>
              )}
              <span
                aria-hidden="true"
                className={cn('absolute inset-x-3 bottom-0 h-0.5 bg-ink transition-opacity duration-[var(--dur-micro)]', tab === t.id ? 'opacity-100' : 'opacity-0')}
              />
            </button>
          ))}
        </div>
      )}
      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col',
          'md:grid md:grid-cols-[minmax(320px,1fr)_minmax(0,1fr)] md:grid-rows-[minmax(0,1fr)_minmax(0,1fr)]',
          'lg:grid-cols-[400px_minmax(0,1fr)_340px] lg:grid-rows-[minmax(0,1fr)]',
        )}
      >
        {panel(
          'queue',
          'flex-1 md:row-span-2 md:border-r md:border-border lg:row-span-1',
          <QueuePanel
            state={state}
            source={source}
            actions={actions}
            counts={counts}
            focusRequest={focusRequest}
            tour={step?.draft && { draft: step.draft.id, steps: step.steps ?? false }}
          />,
        )}
        {panel(
          'map',
          'flex-1 md:col-start-2 md:row-start-2 md:border-t md:border-border lg:row-start-1 lg:border-t-0',
          <MapPanel state={state} noCountry={source.own?.country === null} onShowCard={showCard} />,
        )}
        {panel(
          'controls',
          'flex-1 overflow-y-auto md:col-start-2 md:row-start-1 lg:col-start-3 lg:border-l lg:border-border',
          <ControlsPanel
            state={state}
            source={{ ...source, setAlpha, sealedLog, stop }}
            onNewRun={onNewRun}
            onShowCard={showCard}
            touring={step !== undefined}
          />,
        )}
      </div>
    </div>
  )
}
