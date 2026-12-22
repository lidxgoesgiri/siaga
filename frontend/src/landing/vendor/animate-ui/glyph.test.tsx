import { render } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GlyphBackground } from './glyph'

/** A drawing context that accepts every call. */
const context = (known: Record<string, unknown>) =>
  new Proxy(known, { get: (target, key) => target[key as string] ?? (() => ({})) })

function show(renderer: string) {
  const compileShader = vi.fn()
  const drawArrays = vi.fn()
  const webgl = context({ compileShader, drawArrays, getParameter: () => renderer })
  const flat = context({ measureText: () => ({ width: 7 }), getImageData: () => ({ data: [0, 0, 0, 255] }) })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(((type: string) =>
    type === 'webgl' ? webgl : flat) as never)
  render(<GlyphBackground />)
  return { compileShader, drawArrays }
}

beforeEach(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal('ResizeObserver', Observer)
  vi.stubGlobal('IntersectionObserver', Observer)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 800, 600))
})

describe('GlyphBackground', () => {
  it('draws the glyphs on a GPU', () => {
    expect(show('ANGLE (NVIDIA, NVIDIA GeForce RTX 4060)').drawArrays).toHaveBeenCalled()
  })

  it.each(['ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))', 'llvmpipe (LLVM 19.1.1, 256 bits)', 'ANGLE (Microsoft, Microsoft Basic Render Driver)'])(
    'leaves them out on a computer without a GPU: %s',
    (renderer) => {
      const { compileShader, drawArrays } = show(renderer)
      expect(compileShader).not.toHaveBeenCalled()
      expect(drawArrays).not.toHaveBeenCalled()
      expect(document.querySelector('canvas')).toBeNull()
    },
  )
})
