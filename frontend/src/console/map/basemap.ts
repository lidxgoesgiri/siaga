/*
  Basemap: OpenFreeMap's "dark" style. It needs no API key or account, its tiles are built from
  OpenStreetMap by OpenMapTiles, and the style carries the attribution below. The attribution is
  also set as the control's custom attribution, so it shows before the style loads (or when it
  cannot load); once the style's own credit arrives, the map shows only that one.
*/
import type { LayerSpecification, StyleSpecification } from 'maplibre-gl'
import { readToken } from '@/shared/styles/read-token'

export const BASEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/dark'

export const BASEMAP_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> ' +
  '<a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">&copy; OpenMapTiles</a> ' +
  'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>'

/** Meridians and parallels every `step` degrees, each with its label. */
export function graticule(step: number) {
  const line = (degrees: number, [positive, negative]: [string, string], coordinates: [number, number][]) => ({
    type: 'Feature' as const,
    properties: {
      label: degrees === 0 ? '0°' : `${Math.abs(degrees).toFixed(step < 1 ? 1 : 0)}° ${degrees > 0 ? positive : negative}`,
    },
    geometry: { type: 'LineString' as const, coordinates },
  })
  const every = (limit: number) => {
    const count = Math.floor(limit / step)
    return Array.from({ length: 2 * count + 1 }, (_, i) => Number(((i - count) * step).toFixed(1)))
  }
  return {
    type: 'FeatureCollection' as const,
    features: [
      ...every(180).map((lon) => line(lon, ['E', 'W'], [[lon, -85], [lon, 85]])),
      ...every(85).map((lat) => line(lat, ['N', 'S'], [[-180, lat], [180, lat]])),
    ],
  }
}

/** Degrees between the lines, and the zoom from which that step is drawn. */
const GRID_STEPS = [[30, 0], [10, 2.5], [5, 3.5], [2, 4.8], [1, 5.8], [0.5, 6.8], [0.2, 8.1], [0.1, 9.1]] as const

/** The map without a basemap: a coordinate grid that is made here, so it needs no network. */
export function gridStyle(): StyleSpecification {
  const canvas = readToken('--canvas', '#0B0D10')
  const line = readToken('--border', '#2A3039')
  const label = readToken('--ink-dim', '#9AA3AF')
  return {
    version: 8,
    sources: Object.fromEntries(
      GRID_STEPS.map(([step]) => [`grid-${step}`, { type: 'geojson', data: graticule(step) }]),
    ),
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': canvas } },
      ...GRID_STEPS.flatMap(([step, minzoom], index): LayerSpecification[] => {
        const source = `grid-${step}`
        const range = { source, minzoom, maxzoom: GRID_STEPS[index + 1]?.[1] ?? 24 }
        return [
          { id: source, type: 'line', ...range, paint: { 'line-color': line } },
          {
            id: `${source}-labels`,
            type: 'symbol',
            ...range,
            layout: {
              'symbol-placement': 'line',
              'symbol-spacing': 320,
              'text-field': ['get', 'label'],
              'text-font': ['JetBrains Mono Variable'],
              'text-size': 12,
              'text-rotation-alignment': 'viewport',
            },
            paint: { 'text-color': label, 'text-halo-color': canvas, 'text-halo-width': 3 },
          },
        ]
      }),
    ],
  }
}
