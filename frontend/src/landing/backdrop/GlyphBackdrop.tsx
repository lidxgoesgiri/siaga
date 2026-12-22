import { readToken } from '@/shared/styles/read-token'
import { useTheme } from '@/shared/theme/theme'
import { GlyphBackground } from '../vendor/animate-ui/glyph'
import { backdropControl } from './control'

/**
 * Faint glyphs that drift behind the Problem section, brighter where the haze passes and around
 * the pointer, so the red ring the section adds for each real P0 post stands out. With reduced
 * motion the field is drawn once and stays still.
 */
export default function GlyphBackdrop() {
  useTheme() // Renders again for a new theme, to read its colors.
  return (
    <div className="landing-backdrop absolute inset-0">
      <GlyphBackground
        controlRef={backdropControl}
        interactive={false}
        windowPointer
        fontSize={12}
        rest={0.04}
        haze={0.25}
        glowColor={readToken('--ink-dim', '#9AA3AF')}
        shapeColor={readToken('--emergency', '#FF5B3A')}
      />
    </div>
  )
}
