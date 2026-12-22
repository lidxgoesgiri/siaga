/*
  Basemap: OpenFreeMap's "dark" style, and its "positron" style in the light theme. They need no
  API key or account, their tiles are built from OpenStreetMap by OpenMapTiles, and each style
  carries the attribution below. The attribution is also set as the control's custom attribution,
  so it shows before the style loads (or when it cannot load); once the style's own credit
  arrives, the map shows only that one.
*/
import type { LayerSpecification, StyleSpecification } from 'maplibre-gl'
import { readToken } from '@/shared/styles/read-token'
import type { Theme } from '@/shared/theme/theme'

const BASEMAP_STYLE_URLS: Record<Theme, string> = {
  dark: 'https://tiles.openfreemap.org/styles/dark',
  light: 'https://tiles.openfreemap.org/styles/positron',
}

export function basemapStyleUrl(theme: Theme): string {
  return BASEMAP_STYLE_URLS[theme]
}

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

/** The colors of the grid on a page without the stylesheet, such as a test. */
const GRID_COLORS: Record<Theme, { canvas: string; line: string; label: string }> = {
  dark: { canvas: '#0B0D10', line: '#2A3039', label: '#9AA3AF' },
  light: { canvas: '#F4F6F8', line: '#D0D7E0', label: '#495360' },
}

/** The map without a basemap: a coordinate grid that is made here, so it needs no network. */
export function gridStyle(theme: Theme): StyleSpecification {
  const canvas = readToken('--canvas', GRID_COLORS[theme].canvas)
  const line = readToken('--border', GRID_COLORS[theme].line)
  const label = readToken('--ink-dim', GRID_COLORS[theme].label)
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
