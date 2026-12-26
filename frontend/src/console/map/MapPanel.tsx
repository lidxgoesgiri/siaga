import { MapPin, X } from 'lucide-react'
import { lazy, Suspense, useCallback, useState } from 'react'
import type { Card, Incident } from '@/contract'
import { CountingNumber } from '@/shared/components/CountingNumber'
import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { formatClock, plural } from '../format'
import type { ConsoleState } from '../data/store'
import { incidentLabel } from './incident-label'
import { decodeEntities } from '@/shared/lib/entities'

// MapLibre is most of the console's JavaScript; load it in a chunk of its own after the queue.
const IncidentMap = lazy(() => import('./IncidentMap'))

export interface MapPanelProps {
  state: ConsoleState
  /** The visitor's own messages came without a country, so no town in them is looked up. */
  noCountry?: boolean
  /** Asks the queue to focus a card (and the phone layout to switch to the queue tab). */
  onShowCard: (id: string) => void
}

/** Center column: the incident map, the selected incident and a plain list of incidents. */
export function MapPanel({ state, noCountry = false, onShowCard }: MapPanelProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [mapFailed, setMapFailed] = useState(false)
  const [tiles, setTiles] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [attempt, setAttempt] = useState(0)
  const onUnavailable = useCallback(() => setMapFailed(true), [])
  const onTilesLoading = useCallback(() => setTiles('loading'), [])
  const onTileError = useCallback(() => setTiles('failed'), [])
  // The rest of the map settling does not bring a failed tile back; "Retry tiles" does.
  const onTilesReady = useCallback(() => setTiles((now) => (now === 'loading' ? 'ready' : now)), [])
  const tilesFailed = !mapFailed && tiles === 'failed'
  const selected = state.incidents.find((i) => i.id === selectedId) ?? null
  const sorted = [...state.incidents].sort((a, b) => b.open_urgent - a.open_urgent || b.count - a.count)

  return (
    // Scrolls where the map, the open incident and the list do not fit together, as on a tablet.
    <section aria-labelledby="map-title" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <header className="flex items-baseline gap-3 border-b border-border px-4 py-3">
        <h2 id="map-title" className="font-display text-xl font-semibold">
          Incidents
        </h2>
        <p className="text-xs text-ink-dim">
          <CountingNumber value={state.incidents.length} className="text-ink" /> on the map · red: urgent cards to act on,
          grey ring: none open
        </p>
      </header>
      <div className={cn(tilesFailed && 'flex items-center gap-3 border-b border-border px-4 py-2')}>
        {/* On the page before its text, so a screen reader announces the outage. */}
        <p role="status" className="flex-1 text-xs text-ink">
          {tilesFailed && 'Basemap tiles unavailable. Incident coordinates and list shown below.'}
        </p>
        {tilesFailed && (
          <Button
            size="sm"
            onClick={() => {
              onTilesLoading()
              setAttempt(attempt + 1)
            }}
          >
            Retry tiles
          </Button>
        )}
      </div>
      {!mapFailed && (
        <div className="relative min-h-[260px] flex-[3]">
          {tiles === 'loading' && (
            // Beside the zoom buttons, in the margin that the fitted view keeps free of markers.
            <p className="pointer-events-none absolute top-3 right-16 z-10 rounded-md bg-canvas px-2 py-1 text-xs text-ink-dim">
              Loading map tiles…
            </p>
          )}
          <Suspense fallback={null}>
            <IncidentMap
              incidents={state.incidents}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onUnavailable={onUnavailable}
              attempt={attempt}
              onTilesLoading={onTilesLoading}
              onTileError={onTileError}
              onTilesReady={onTilesReady}
            />
          </Suspense>
        </div>
      )}
      {mapFailed && (
        <p className="border-b border-border px-4 py-3 text-xs text-ink-dim">
          The map could not start in this browser (it needs WebGL). The incidents are listed below.
        </p>
      )}
      {selected && (
        <IncidentDetails
          incident={selected}
          cards={state.cards}
          onClose={() => setSelectedId(null)}
          onShowCard={onShowCard}
        />
      )}
      <div className={cn('min-h-24 overflow-y-auto border-t border-border', mapFailed ? 'flex-1' : 'max-h-[40%] flex-[2]')}>
        {sorted.length === 0 ? (
          <p className="px-4 py-3 text-sm text-ink-dim">
            {noCountry
              ? 'No country was chosen, so the towns in these messages are not looked up. Start over to choose one.'
              : 'No incident yet. Reports in the queue that share a place and time form one.'}
          </p>
        ) : (
          <ul aria-label="Incident list" className="divide-y divide-border">
            {sorted.map((incident) => (
              <li key={incident.id}>
                <button
                  type="button"
                  aria-pressed={incident.id === selectedId}
                  onClick={() => setSelectedId(incident.id)}
                  className="flex w-full items-center gap-3 px-4 py-2 text-left text-sm hover:bg-surface pointer-coarse:min-h-11"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      'inline-flex size-6 shrink-0 items-center justify-center rounded-full font-mono text-xs tabular-nums',
                      incident.open_urgent > 0 ? 'bg-emergency text-on-emergency' : 'text-ink-dim ring-2 ring-ink-dim ring-inset',
                    )}
                  >
                    {incident.count}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{incidentLabel(incident)}</span>
                    {(mapFailed || tilesFailed) && (
                      <span className="block font-mono text-xs text-ink-dim tabular-nums">
                        {incident.lat.toFixed(2)}, {incident.lon.toFixed(2)}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}

function IncidentDetails({
  incident,
  cards,
  onClose,
  onShowCard,
}: {
  incident: Incident
  cards: Card[]
  onClose: () => void
  onShowCard: (id: string) => void
}) {
  const members = incident.message_ids
    .map((id) => cards.find((c) => c.id === id))
    .filter((c): c is Card => c !== undefined)
  return (
    <div role="region" aria-label="Selected incident" className="border-t border-border bg-surface-raised px-4 py-3">
      <div className="flex items-start gap-2">
        <MapPin aria-hidden="true" className="mt-0.5 size-4 text-ink-dim" />
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-lg font-semibold">{incident.place ?? 'Uncertain location'}</h3>
          <p className="text-xs text-ink-dim">
            <CountingNumber value={incident.count} className="text-ink" /> reports ·{' '}
            {incident.open_urgent > 0 ? (
              <span className="text-emergency">{plural(incident.open_urgent, 'urgent card')} to act on</span>
            ) : (
              'no urgent card open'
            )}{' '}
            · <span className="font-mono tabular-nums">{formatClock(incident.first_at)}</span>
            {incident.last_at !== incident.first_at && (
              <>
                {' '}
                to <span className="font-mono tabular-nums">{formatClock(incident.last_at)}</span>
              </>
            )}
          </p>
        </div>
        <Button variant="ghost" size="icon" aria-label="Close incident" onClick={onClose}>
          <X aria-hidden="true" />
        </Button>
      </div>
      {members.length > 0 && (
        <ul className="mt-2 flex max-h-40 flex-col gap-1 overflow-y-auto">
          {members.map((card) => (
            <li key={card.id} className="flex items-start gap-2 text-sm">
              <p className="min-w-0 flex-1 truncate" title={decodeEntities(card.text)}>
                {decodeEntities(card.text)}
              </p>
              <Button size="sm" onClick={() => onShowCard(card.id)}>
                Show in queue
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
