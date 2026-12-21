import { describe, expect, it } from 'vitest'
import { graticule, gridStyle } from './basemap'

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
    expect(JSON.stringify(gridStyle())).not.toMatch(/https?:/)
  })
})
