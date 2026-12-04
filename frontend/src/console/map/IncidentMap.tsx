import 'maplibre-gl/dist/maplibre-gl.css'
import { AttributionControl, LngLatBounds, Map as MapLibreMap, Marker, NavigationControl, setWorkerUrl } from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import { useEffect, useRef, useState } from 'react'
import type { Incident } from '@/contract'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { plural } from '../format'
import { BASEMAP_ATTRIBUTION, BASEMAP_STYLE_URL } from './basemap'

// MapLibre loads its tile worker from a separate file; point it at the copy Vite emits.
setWorkerUrl(workerUrl)

export interface IncidentMapProps {
  incidents: Incident[]
  selectedId: string | null
  onSelect: (id: string) => void
  /** Called once when WebGL or the map cannot start; the incident list then stands alone. */
  onUnavailable: () => void
}

export function incidentLabel(incident: Incident): string {
  const place = incident.place ?? 'Uncertain location'
  const urgent = incident.open_urgent > 0 ? `${incident.open_urgent} unactioned urgent` : 'all urgent cards actioned'
  return `${place}: ${plural(incident.count, 'report')}, ${urgent}`
}

function styleMarker(element: HTMLButtonElement, incident: Incident, selected: boolean) {
  const urgent = incident.open_urgent > 0
  element.dataset.state = urgent ? 'urgent' : 'idle'
  element.dataset.selected = selected ? 'true' : 'false'
  element.textContent = String(incident.count)
  element.setAttribute('aria-label', incidentLabel(incident))
  element.setAttribute('aria-pressed', selected ? 'true' : 'false')
}

/**
 * MapLibre map of the run's incidents. A marker is a red disc with the report count while the
 * incident has unactioned urgent cards, and a hollow grey ring once all are actioned.
 */
export function IncidentMap({ incidents, selectedId, onSelect, onUnavailable }: IncidentMapProps) {
  const { animate } = useMotionPreference()
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibreMap | null>(null)
  const markers = useRef(new Map<string, { marker: Marker; element: HTMLButtonElement }>())
  const fitted = useRef(false)
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const node = container.current
    if (!node) return
    let instance: MapLibreMap
    try {
      instance = new MapLibreMap({
        container: node,
        style: BASEMAP_STYLE_URL,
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
    instance.addControl(new AttributionControl({ compact: false, customAttribution: BASEMAP_ATTRIBUTION }), 'bottom-right')
    instance.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    instance.touchZoomRotate.disableRotation()
    map.current = instance
    setReady(true)
    const resize = new ResizeObserver(() => instance.resize())
    resize.observe(node)
    const current = markers.current
    return () => {
      resize.disconnect()
      for (const { marker } of current.values()) marker.remove()
      current.clear()
      instance.remove()
      map.current = null
      fitted.current = false
    }
  }, [onUnavailable])

  useEffect(() => {
    const instance = map.current
    if (!ready || !instance) return
    const seen = new Set<string>()
    for (const incident of incidents) {
      seen.add(incident.id)
      const existing = markers.current.get(incident.id)
      if (existing) {
        existing.marker.setLngLat([incident.lon, incident.lat])
        styleMarker(existing.element, incident, incident.id === selectedId)
        continue
      }
      const element = document.createElement('button')
      element.type = 'button'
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
    if (!fitted.current && incidents.length > 0) {
      fitted.current = true
      const bounds = new LngLatBounds()
      for (const incident of incidents) bounds.extend([incident.lon, incident.lat])
      instance.fitBounds(bounds, { padding: 60, maxZoom: 9, duration: animate ? 600 : 0 })
    }
  }, [incidents, selectedId, ready, animate])

  const fitAll = () => {
    const instance = map.current
    if (!instance || incidents.length === 0) return
    const bounds = new LngLatBounds()
    for (const incident of incidents) bounds.extend([incident.lon, incident.lat])
    instance.fitBounds(bounds, { padding: 60, maxZoom: 9, duration: animate ? 600 : 0 })
  }

  return (
    <div className="relative h-full min-h-0 w-full">
      {/* MapLibre's own CSS sets position: relative on its container, so the container fills a positioned box. */}
      <div className="absolute inset-0">
        <div ref={container} className="h-full w-full" role="region" aria-label="Incident map" />
      </div>
      {incidents.length > 0 && (
        <button
          type="button"
          onClick={fitAll}
          className="absolute top-2 left-2 z-10 rounded-md border border-input bg-surface px-3 py-1.5 text-xs font-semibold text-ink pointer-coarse:min-h-11"
        >
          Fit to incidents
        </button>
      )}
    </div>
  )
}
