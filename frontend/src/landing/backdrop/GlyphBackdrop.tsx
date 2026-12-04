import { GlyphBackground } from '../vendor/animate-ui/glyph'
import { backdropControl } from './control'

/**
 * Glyphs that drift behind every section, brighter where the haze passes and around the pointer.
 * The haze trails the scroll, and the Problem section adds one red ring per real P0 post. With
 * reduced motion the field is drawn once and stays still.
 */
export default function GlyphBackdrop() {
  return (
    <div className="landing-backdrop absolute inset-0">
      <GlyphBackground
        controlRef={backdropControl}
        interactive={false}
        windowPointer
        followScroll
        fontSize={12}
        rest={0.1}
        haze={0.5}
        glowColor="#5A6473"
        shapeColor="#FF5B3A"
      />
    </div>
  )
}
