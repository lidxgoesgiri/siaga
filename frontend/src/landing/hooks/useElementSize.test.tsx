import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useElementSize } from './useElementSize'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function Box() {
  const [ref, { width }] = useElementSize<HTMLDivElement>()
  return <div ref={ref}>{width}</div>
}

it('knows the size in the first frame, before the observer reports it', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  )
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(400)
  render(<Box />)
  expect(screen.getByText('400')).toBeTruthy()
})
