import { lazy, Suspense } from 'react'
import { useIntent } from '../hooks/useIntent'

// The glyph sea is its own chunk, fetched on the visitor's first sign of use (a pointer move,
// scroll, touch or key), so a page that is only opened carries none of its WebGL.
const GlyphBackdrop = lazy(() => import('./GlyphBackdrop'))

/**
 * The glyph sea behind the Problem section, faded out at its top and bottom edges. It is held to
 * 40% behind the text column (the full width below `lg`), and to 35% in the light theme, so the
 * paragraph keeps 4.5:1 while a red ring passes under it.
 */
export function Backdrop() {
  const { ready } = useIntent({ pointer: true })
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 -z-10 overflow-hidden opacity-(--behind-text) [--behind-text:0.35] dark:[--behind-text:0.4] [mask-image:linear-gradient(to_bottom,transparent,black_12%,black_88%,transparent)] lg:opacity-100 lg:[mask-image:linear-gradient(to_bottom,transparent,black_12%,black_88%,transparent),linear-gradient(to_right,rgb(0_0_0/var(--behind-text))_70%,black_90%)] lg:[mask-composite:intersect]"
    >
      {ready ? (
        <Suspense fallback={null}>
          <GlyphBackdrop />
        </Suspense>
      ) : null}
    </div>
  )
}
