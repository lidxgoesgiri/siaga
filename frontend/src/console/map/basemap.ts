/*
  Basemap: OpenFreeMap's "dark" style. It needs no API key or account, its tiles are built from
  OpenStreetMap by OpenMapTiles, and the style carries the attribution below. The attribution is
  also set as the control's custom attribution, so it shows before the style loads (or when it
  cannot load); once the style's own credit arrives, the map shows only that one.
*/
export const BASEMAP_STYLE_URL = 'https://tiles.openfreemap.org/styles/dark'

export const BASEMAP_ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noreferrer">OpenFreeMap</a> ' +
  '<a href="https://www.openmaptiles.org/" target="_blank" rel="noreferrer">&copy; OpenMapTiles</a> ' +
  'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>'
