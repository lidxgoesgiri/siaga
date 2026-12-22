import type { HeroMessage } from '@/contract'

/*
  The hero flow: real posts from one event pass the gate as dots.

  Height is the gate score g on a log scale, color is the dataset label (red = P0). The threshold
  line sits at g = 1. A dot travels from the left edge to the gate; there, a dot above the line
  stacks in the "Read by people" column, a dot below the line fades into the summary, and a P0
  dot below the line stays, ringed, as a missed post.

  Positions are a pure function of the elapsed time, so pausing only stops the clock, and the
  final frame (reduced motion) is the same function evaluated after the last post settled.
*/

/** Milliseconds over which the whole event plays, from its first post to its last. */
export const PLAY_MS = 32_000
/** Milliseconds a dot takes from the left edge to the gate. */
export const TRAVEL_MS = 3_800
/** Milliseconds a dot takes from the gate to its place in the column, summary or missed row. */
export const SETTLE_MS = 700
/** Milliseconds the settled frame is held before the event plays again. */
export const HOLD_MS = 4_000

export const LOOP_MS = PLAY_MS + TRAVEL_MS + SETTLE_MS + HOLD_MS
/** The elapsed time at which every post has settled: the frame shown for reduced motion. */
export const FINAL_MS = PLAY_MS + TRAVEL_MS + SETTLE_MS

/** The elapsed time the hero opens at, so the first frame shows a stream already running. */
export const INITIAL_ELAPSED_MS = 14_000

export type DotFate = 'read' | 'summary' | 'missed'

export interface FlowDot {
  message: HeroMessage
  /** Milliseconds after the start at which the dot enters. */
  spawnAt: number
  fate: DotFate
  /** Index among dots with the same fate, in arrival order. */
  slot: number
}

export interface FlowCounts {
  scanned: number
  read: number
  missed: number
}

/** Orders posts by arrival and spreads them over PLAY_MS, keeping the event's own rhythm. */
export function buildDots(messages: readonly HeroMessage[]): FlowDot[] {
  const sorted = [...messages].sort((a, b) => a.t - b.t)
  if (sorted.length === 0) return []
  const first = sorted[0].t
  const span = Math.max(sorted[sorted.length - 1].t - first, 1)
  const slots: Record<DotFate, number> = { read: 0, summary: 0, missed: 0 }
  return sorted.map((message) => {
    const fate: DotFate = message.passed ? 'read' : message.is_p0 ? 'missed' : 'summary'
    const dot = { message, spawnAt: ((message.t - first) / span) * PLAY_MS, fate, slot: slots[fate] }
    slots[fate] += 1
    return dot
  })
}

/** Counts at elapsed time `at`: a post counts once it reached the gate. */
export function countsAt(dots: readonly FlowDot[], at: number): FlowCounts {
  const counts: FlowCounts = { scanned: 0, read: 0, missed: 0 }
  for (const dot of dots) {
    if (at < dot.spawnAt + TRAVEL_MS) continue
    counts.scanned += 1
    if (dot.fate === 'read') counts.read += 1
    if (dot.fate === 'missed') counts.missed += 1
  }
  return counts
}

/** Final counts, read straight from the sample. */
export function finalCounts(messages: readonly HeroMessage[]): FlowCounts {
  return {
    scanned: messages.length,
    read: messages.filter((m) => m.passed).length,
    missed: messages.filter((m) => m.is_p0 && !m.passed).length,
  }
}

/** Log-scale domain for g that keeps g = 1 inside with room on both sides. */
export function gDomain(messages: readonly HeroMessage[]): [number, number] {
  const logs = messages
    .map((m) => Math.log10(Math.max(m.g, 1e-6)))
    .sort((a, b) => a - b)
  if (logs.length === 0) return [-2, 1]
  const lo = logs[Math.floor(logs.length * 0.02)]
  const hi = logs[Math.min(logs.length - 1, Math.ceil(logs.length * 0.98))]
  return [Math.min(lo, -0.6) - 0.15, Math.max(hi, 0.6) + 0.15]
}

export interface FlowLayout {
  width: number
  height: number
  top: number
  bottom: number
  gateX: number
  lineY: number
  colX0: number
  colX1: number
  cell: number
  perRow: number
  missedPerRow: number
  summaryX: number
  summaryY: number
}

export function computeLayout(width: number, height: number, domain: [number, number], nRead: number): FlowLayout {
  const top = 34
  const bottom = height - 30
  const [lo, hi] = domain
  const lineY = bottom - ((0 - lo) / (hi - lo)) * (bottom - top)
  const gateX = Math.round(width * (width < 520 ? 0.56 : 0.6))
  const colX0 = gateX + 22
  const colX1 = width - 10
  let cell = 9
  let perRow = Math.max(1, Math.floor((colX1 - colX0) / cell))
  const room = lineY - top - 14
  while (cell > 4 && Math.ceil(nRead / perRow) * cell > room) {
    cell -= 1
    perRow = Math.max(1, Math.floor((colX1 - colX0) / cell))
  }
  return {
    width,
    height,
    top,
    bottom,
    gateX,
    lineY,
    colX0,
    colX1,
    cell,
    perRow,
    missedPerRow: Math.max(1, Math.floor((colX1 - colX0) / 13)),
    summaryX: colX0 + (colX1 - colX0) * 0.55,
    summaryY: bottom - 8,
  }
}

export function yOfG(g: number, domain: [number, number], layout: FlowLayout): number {
  const [lo, hi] = domain
  const v = Math.min(Math.max(Math.log10(Math.max(g, 1e-6)), lo), hi)
  return layout.bottom - ((v - lo) / (hi - lo)) * (layout.bottom - layout.top)
}

function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3)
}

export interface DotState {
  x: number
  y: number
  alpha: number
  /** Ring a missed P0 post. */
  ring: boolean
  visible: boolean
}

/** Where a dot is at elapsed time `at`. */
export function dotAt(dot: FlowDot, at: number, layout: FlowLayout, domain: [number, number]): DotState {
  const y0 = yOfG(dot.message.g, domain, layout)
  const age = at - dot.spawnAt
  if (age < 0) return { x: 0, y: y0, alpha: 0, ring: false, visible: false }
  if (age < TRAVEL_MS) {
    const p = age / TRAVEL_MS
    return { x: p * layout.gateX, y: y0, alpha: Math.min(1, p * 10), ring: false, visible: true }
  }
  const q = easeOut(Math.min(1, (age - TRAVEL_MS) / SETTLE_MS))
  if (dot.fate === 'read') {
    const tx = layout.colX0 + (dot.slot % layout.perRow) * layout.cell + layout.cell / 2
    const ty = layout.lineY - 12 - Math.floor(dot.slot / layout.perRow) * layout.cell
    return { x: lerp(layout.gateX, tx, q), y: lerp(y0, ty, q), alpha: 1, ring: false, visible: true }
  }
  if (dot.fate === 'missed') {
    const tx = layout.colX0 + 6 + (dot.slot % layout.missedPerRow) * 13
    const ty = layout.lineY + 20 + Math.floor(dot.slot / layout.missedPerRow) * 13
    return { x: lerp(layout.gateX, tx, q), y: lerp(y0, ty, q), alpha: 1, ring: q > 0.6, visible: true }
  }
  return {
    x: lerp(layout.gateX, layout.summaryX, q),
    y: lerp(y0, layout.summaryY, q),
    alpha: 1 - q,
    ring: false,
    visible: q < 1,
  }
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}
