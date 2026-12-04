import type { GlyphHandle } from '../vendor/animate-ui/glyph'

/**
 * The page backdrop's control: set while the glyph backdrop is mounted, null before it loads.
 * The Problem section starts its P0 rings through it.
 */
export const backdropControl: { current: GlyphHandle | null } = { current: null }
