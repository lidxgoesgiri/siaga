import { lazy, Suspense } from 'react'
import { useIntent } from '../hooks/useIntent'

// The glyph sea is its own chunk, fetched on the visitor's first sign of use (a pointer move,
// scroll, touch or key), so a page that is only opened carries none of its WebGL.
const GlyphBackdrop = lazy(() => import('./GlyphBackdrop'))

/** The glyph sea behind the whole landing page, fixed to the viewport. */
export function Backdrop() {
  const { ready } = useIntent({ pointer: true })
  return (
    <div aria-hidden="true" className="pointer-events-none fixed inset-0 -z-10">
      {ready ? (
        <Suspense fallback={null}>
          <GlyphBackdrop />
        </Suspense>
      ) : null}
    </div>
  )
}
