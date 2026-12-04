/*
  Motion tokens from the UI spec ("Sistem gerak dan library"). The durations and easing curves
  mirror src/shared/styles/tokens.css; tokens.test.ts fails if the two drift apart.
*/

/** Durations in milliseconds: micro for hover and press, ui for cards and panels, emph for emphasis. */
export const DURATION_MS = {
  micro: 120,
  ui: 220,
  emph: 360,
} as const

/** A cubic-bezier curve as [x1, y1, x2, y2]. */
export type CubicBezier = readonly [number, number, number, number]

/** Easing curves: out for elements entering, inOut for elements moving. */
export const EASE = {
  out: [0.22, 1, 0.36, 1],
  inOut: [0.65, 0, 0.35, 1],
} as const satisfies Record<string, CubicBezier>

/** Exits take 70% of the matching entrance duration. */
export const EXIT_RATIO = 0.7

/** Exit duration in whole milliseconds for an entrance duration in milliseconds. */
export function exitDuration(ms: number): number {
  return Math.round(ms * EXIT_RATIO)
}

/** Stagger at most 8 elements, 40 to 60 ms apart. */
export const STAGGER = {
  maxItems: 8,
  minGapMs: 40,
  maxGapMs: 60,
} as const

/** Scrub range for pinned landing sections. */
export const SCRUB = {
  min: 0.6,
  max: 1,
} as const

/** Console springs never bounce. */
export const SPRING = {
  bounce: 0,
} as const

/** At most two pinned sections on the landing page. */
export const MAX_PINNED_SECTIONS = 2

/** Below this viewport width, pinning is off and sections use a plain reveal. */
export const PIN_MIN_WIDTH_PX = 768

/** The hero canvas renders at a device pixel ratio of at most 2. */
export const HERO_MAX_DPR = 2

/** Counters update at most four times per second. */
export const COUNTER_MAX_HZ = 4
