import { afterEach, describe, expect, it } from 'vitest'
import { basemapStyleUrl, graticule, gridStyle } from './basemap'

it('has a basemap for each theme', () => {
  expect(basemapStyleUrl('dark')).toBe('https://tiles.openfreemap.org/styles/dark')
  expect(basemapStyleUrl('light')).toBe('https://tiles.openfreemap.org/styles/positron')
})

describe('the grid shown without a basemap', () => {
  it('draws labelled meridians and parallels', () => {
    const lines = new Map(graticule(10).features.map((f) => [f.properties.label, f.geometry.coordinates]))
    expect(lines.get('80° W')).toEqual([[-80, -85], [-80, 85]])
    expect(lines.get('40° N')).toEqual([[-180, 40], [180, 40]])
    expect(lines.has('0°')).toBe(true)
    // No rounding noise at a tenth of a degree.
    const labels = graticule(0.1).features.map((f) => f.properties.label)
    expect(labels).toContain('0.3° S')
    expect(labels.every((label) => /^(0|\d+\.\d)°( [NSEW])?$/.test(label))).toBe(true)
  })

  it('needs nothing from the network', () => {
    expect(JSON.stringify(gridStyle('dark'))).not.toMatch(/https?:/)
  })

  describe('in the colors of the page', () => {
    afterEach(() => document.documentElement.removeAttribute('style'))

    const background = (style: ReturnType<typeof gridStyle>) => style.layers.find((layer) => layer.type === 'background')?.paint

    it('reads them from the stylesheet', () => {
      document.documentElement.style.setProperty('--canvas', '#123456')
      expect(background(gridStyle('light'))).toEqual({ 'background-color': '#123456' })
    })

    it('knows them for each theme without one', () => {
      expect(background(gridStyle('dark'))).toEqual({ 'background-color': '#0B0D10' })
      expect(background(gridStyle('light'))).toEqual({ 'background-color': '#F4F6F8' })
    })
  })
})
