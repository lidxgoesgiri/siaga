import 'maplibre-gl/dist/maplibre-gl.css'
import { AttributionControl, LngLatBounds, Map as MapLibreMap, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { useEffect, useRef } from 'react'
import type { Incident } from '@/contract'
import { useLatest } from '@/shared/hooks/use-latest'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { useTheme } from '@/shared/theme/theme'
import { Button } from '@/shared/ui/button'
import { incidentLabel } from './incident-label'
import { BASEMAP_ATTRIBUTION, basemapStyleUrl, gridStyle } from './basemap'

// MapLibre loads its tile worker from a separate file; point it at the copy Vite emits.
setWorkerUrl(workerUrl)

/** Seconds without a single tile after which the host counts as down. */
const BASEMAP_WAIT_S = 15

export interface IncidentMapProps {
  incidents: Incident[]
  selectedId: string | null
  onSelect: (id: string) => void
  /** Called once when WebGL or the map cannot start; the incident list then stands alone. */
  onUnavailable: () => void
  /** Counts up to load the basemap again. */
  attempt: number
  /** The basemap starts over, on a retry or for a new theme. */
  onTilesLoading: () => void
  /** Part of the basemap, or all of it, did not load. */
  onTileError: () => void
  /** The basemap shows. */
  onTilesReady: () => void
}

function styleMarker(element: HTMLElement, incident: Incident, selected: boolean) {
  const urgent = incident.open_urgent > 0
  element.dataset.state = urgent ? 'urgent' : 'idle'
  element.dataset.selected = selected ? 'true' : 'false'
  element.textContent = String(incident.count)
  element.title = incidentLabel(incident)
}

/**
 * MapLibre map of the run's incidents. A marker is a red disc with the report count while the
 * incident has unactioned urgent cards, and a hollow grey ring once all are actioned. When no
 * part of the basemap loads, a coordinate grid takes its place.
 */
export default function IncidentMap({
  incidents,
  selectedId,
  onSelect,
  onUnavailable,
  attempt,
  onTilesLoading,
  onTileError,
  onTilesReady,
}: IncidentMapProps) {
  const { animate } = useMotionPreference()
  const { theme } = useTheme()
  const latestTheme = useLatest(theme)
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibreMap | null>(null)
  const basemap = useRef<'loading' | 'drawn' | 'grid'>('loading')
  const loadedFor = useRef({ attempt, theme })
  const markers = useRef(new Map<string, { marker: Marker; element: HTMLElement }>())
  // The view follows the incidents until the reader moves the map; "Fit to incidents" follows again.
  const following = useRef(true)
  const fittedTo = useRef('')
  // Shows every incident, when the view follows them and their bounds or the map's size changed.
  const fit = useLatest(() => {
    const instance = map.current
    if (!instance || !following.current || incidents.length === 0) return
    const bounds = new LngLatBounds()
    for (const incident of incidents) bounds.extend([incident.lon, incident.lat])
    const key = bounds.toArray().flat().map((n) => n.toFixed(2)).join()
    if (key === fittedTo.current) return
    fittedTo.current = key
    // Clear of the buttons in the top corners, which are larger for a finger.
    const padding = { top: 66, right: 72, bottom: 60, left: 60 }
    instance.fitBounds(bounds, { padding, maxZoom: 9, duration: animate ? 600 : 0 })
  })
  const basemapFailed = useLatest(() => {
    // A basemap with some tiles missing is still better than the grid.
    if (basemap.current === 'loading') {
      basemap.current = 'grid'
      map.current?.setStyle(gridStyle(theme), { diff: false })
    }
    onTileError()
  })
  const onSelectRef = useLatest(onSelect)
  // Adds, moves, restyles and removes markers to match the incidents; nothing until the map exists.
  const syncMarkers = useLatest(() => {
    const instance = map.current
    if (!instance) return
    const seen = new Set<string>()
    for (const incident of incidents) {
      seen.add(incident.id)
      const existing = markers.current.get(incident.id)
      if (existing) {
        existing.marker.setLngLat([incident.lon, incident.lat])
        styleMarker(existing.element, incident, incident.id === selectedId)
        continue
      }
      // Pointer only: markers of nearby incidents overlap, which fails WCAG 2.5.8 for a control.
      // The incident list next to the map is the equivalent control (same action, full-size
      // buttons) for keyboards and screen readers, so markers stay out of the tab order and the
      // accessibility tree.
      const element = document.createElement('div')
      element.setAttribute('aria-hidden', 'true')
      element.className = `siaga-marker${animate ? ' siaga-marker-enter' : ''}`
      element.addEventListener('click', (event) => {
        event.stopPropagation()
        onSelectRef.current(incident.id)
      })
      styleMarker(element, incident, incident.id === selectedId)
      const marker = new Marker({ element }).setLngLat([incident.lon, incident.lat]).addTo(instance)
      markers.current.set(incident.id, { marker, element })
    }
    for (const [id, { marker }] of markers.current) {
      if (!seen.has(id)) {
        marker.remove()
        markers.current.delete(id)
      }
    }
    fit.current()
  })

  useEffect(() => {
    const node = container.current
    if (!node) return
    let instance: MapLibreMap
    try {
      instance = new MapLibreMap({
        container: node,
        style: basemapStyleUrl(latestTheme.current),
        center: [0, 15],
        zoom: 1,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        cooperativeGestures: false,
      })
    } catch {
      onUnavailable()
      return
    }
    const fallbackAttribution = new AttributionControl({ compact: false, customAttribution: BASEMAP_ATTRIBUTION })
    instance.addControl(fallbackAttribution, 'bottom-right')
    // MapLibre drops only identical strings, and the tiles word their credit differently, so the
    // basemap was credited twice. Once a source's metadata (TileJSON) credits OpenStreetMap
    // itself, use only that.
    const useSourceCredit = () => {
      const credited = Object.keys(instance.getStyle()?.sources ?? {}).some((id) => {
        const attribution = (instance.getSource(id) as { attribution?: unknown } | undefined)?.attribution
        return typeof attribution === 'string' && attribution.includes('OpenStreetMap')
      })
      if (!credited) return
      instance.off('sourcedata', useSourceCredit)
      instance.removeControl(fallbackAttribution)
      instance.addControl(new AttributionControl({ compact: false }), 'bottom-right')
    }
    instance.on('sourcedata', useSourceCredit)
    const drawn = () => {
      if (basemap.current !== 'loading') return
      basemap.current = 'drawn'
      onTilesReady()
    }
    instance.on('sourcedata', (event) => {
      if (event.tile) drawn()
    })
    instance.on('idle', drawn)
    instance.on('error', () => basemapFailed.current())
    instance.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    instance.touchZoomRotate.disableRotation()
    // Only a move made by hand carries the DOM event that started it.
    instance.on('movestart', (event) => {
      if (event.originalEvent) following.current = false
    })
    map.current = instance
    syncMarkers.current()
    const resize = new ResizeObserver(() => {
      instance.resize()
      // The last fit was for the old size.
      fittedTo.current = ''
      fit.current()
    })
    resize.observe(node)
    const current = markers.current
    return () => {
      resize.disconnect()
      for (const { marker } of current.values()) marker.remove()
      current.clear()
      instance.remove()
      map.current = null
      following.current = true
      fittedTo.current = ''
    }
  }, [onUnavailable, basemapFailed, onTilesReady, fit, syncMarkers, latestTheme])

  useEffect(() => {
    const instance = map.current
    if (!instance) return
    const retried = attempt !== loadedFor.current.attempt
    const recolored = theme !== loadedFor.current.theme
    loadedFor.current = { attempt, theme }
    if (retried || (recolored && basemap.current !== 'grid')) {
      basemap.current = 'loading'
      onTilesLoading()
      // Without diff: false an unchanged style would keep its failed tiles.
      instance.setStyle(basemapStyleUrl(theme), { diff: false })
    } else if (recolored) {
      instance.setStyle(gridStyle(theme), { diff: false })
    }
    // The button that was pressed is gone.
    if (retried) instance.getCanvas().focus()
    // A host that hangs raises no error. In the background the map asks for nothing, so that time does not count.
    let seconds = 0
    const wait = setInterval(() => {
      if (basemap.current !== 'loading') clearInterval(wait)
      else if (!document.hidden && ++seconds === BASEMAP_WAIT_S) basemapFailed.current()
    }, 1_000)
    return () => clearInterval(wait)
  }, [attempt, theme, basemapFailed, onTilesLoading])

  useEffect(() => {
    syncMarkers.current()
  }, [incidents, selectedId, animate, syncMarkers])

  const fitAll = () => {
    following.current = true
    fittedTo.current = ''
    fit.current()
  }

  return (
    <div className="relative h-full min-h-0 w-full">
      {/* MapLibre's own CSS sets position: relative on its container, so the container fills a positioned box. */}
      <div className="absolute inset-0">
        <div ref={container} className="h-full w-full" role="region" aria-label="Incident map" />
      </div>
      {incidents.length > 0 && (
        <Button size="sm" onClick={fitAll} className="absolute top-2 left-2 z-10 focus-visible:-outline-offset-4">
          Fit to incidents
        </Button>
      )}
    </div>
  )
}
