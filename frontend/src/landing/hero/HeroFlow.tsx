import { useEffect, useMemo, useRef, useState } from 'react'
import type { HeroMessage } from '@/contract'
import { HERO_MAX_DPR, COUNTER_MAX_HZ } from '@/shared/motion/tokens'
import { score } from '../data/format'
import {
  buildDots,
  computeLayout,
  countsAt,
  dotAt,
  FINAL_MS,
  gDomain,
  INITIAL_ELAPSED_MS,
  LOOP_MS,
  PLAY_MS,
  type FlowCounts,
  type FlowLayout,
} from './flow'
import { decodeEntities } from '@/shared/lib/entities'
import { readToken } from '@/shared/styles/read-token'
import { useTheme } from '@/shared/theme/theme'

export interface HeroFlowProps {
  messages: readonly HeroMessage[]
  /** Automatic motion may run (reduced motion is not requested). */
  animate: boolean
  reducedMotion: boolean
  onCounts: (counts: FlowCounts) => void
  /** Reports the y of g = 1 in CSS pixels, where the DOM threshold line goes. */
  onLineY: (y: number) => void
}

interface Hover {
  message: HeroMessage
  x: number
  y: number
}

/** Canvas of the hero. One requestAnimationFrame loop, stopped off screen and in hidden tabs. */
export function HeroFlow({ messages, animate, reducedMotion, onCounts, onLineY }: HeroFlowProps) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const { theme } = useTheme()
  const dots = useMemo(() => buildDots(messages), [messages])
  const domain = useMemo(() => gDomain(messages), [messages])
  const nRead = useMemo(() => messages.filter((m) => m.passed).length, [messages])
  const [layout, setLayout] = useState<FlowLayout | null>(null)
  const [hover, setHover] = useState<Hover | null>(null)
  const [onScreen, setOnScreen] = useState(true)
  const [pageVisible, setPageVisible] = useState(() => typeof document === 'undefined' || !document.hidden)

  // Elapsed time of the flow survives re-renders and pauses.
  const elapsedRef = useRef(reducedMotion || !animate ? FINAL_MS : INITIAL_ELAPSED_MS)
  const pointerRef = useRef<{ x: number; y: number } | null>(null)
  const hoverRef = useRef<Hover | null>(null)
  const drawRef = useRef<() => void>(() => {})
  const countsRef = useRef(onCounts)
  const lineRef = useRef(onLineY)
  useEffect(() => {
    countsRef.current = onCounts
    lineRef.current = onLineY
  })

  const running = animate && onScreen && pageVisible && hover === null

  // Size: follow the wrapper, at most DPR 2.
  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    if (!wrap || !canvas) return
    const resize = () => {
      const rect = wrap.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, HERO_MAX_DPR)
      canvas.width = Math.max(1, Math.round(rect.width * dpr))
      canvas.height = Math.max(1, Math.round(rect.height * dpr))
      const next = computeLayout(rect.width, rect.height, domain, nRead)
      setLayout(next)
      lineRef.current(next.lineY)
    }
    // It reports the first size too, once the page is laid out. Reading it here would force that layout.
    const observer = new ResizeObserver(resize)
    observer.observe(wrap)
    return () => observer.disconnect()
  }, [domain, nRead])

  // Pause off screen and in background tabs.
  useEffect(() => {
    const wrap = wrapRef.current
    if (!wrap || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting))
    io.observe(wrap)
    const onVisibility = () => setPageVisible(!document.hidden)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      io.disconnect()
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [])

  // Reduced motion shows the settled frame.
  useEffect(() => {
    if (reducedMotion) elapsedRef.current = FINAL_MS
  }, [reducedMotion])

  // Drawing. Starts over for a new theme, because it reads the colors once.
  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !layout) return
    const p0Color = readToken('--emergency', '#FF5B3A')
    const otherColor = readToken('--ink-dim', '#9AA3AF')
    const inkColor = readToken('--ink', '#ECEEF1')
    const draw = () => {
      const scale = canvas.width / layout.width
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.clearRect(0, 0, layout.width, layout.height)
      const at = elapsedRef.current
      const settled = at >= FINAL_MS

      // The gate: a faint vertical where the decision happens.
      ctx.globalAlpha = 0.14
      ctx.fillStyle = inkColor
      ctx.fillRect(layout.gateX, layout.top - 8, 1, layout.bottom - layout.top + 8)

      // In the settled frame the stream area keeps every post as a faint history scatter.
      if (settled) {
        for (const dot of dots) {
          const x = (dot.spawnAt / PLAY_MS) * (layout.gateX - 8) + 4
          const y = dotAt(dot, 0, layout, domain).y
          const p0 = dot.message.is_p0
          ctx.globalAlpha = p0 ? 0.45 : 0.28
          ctx.fillStyle = p0 ? p0Color : otherColor
          ctx.beginPath()
          ctx.arc(x, y, p0 ? 2.2 : 1.8, 0, Math.PI * 2)
          ctx.fill()
        }
      }

      for (const dot of dots) {
        const state = dotAt(dot, at, layout, domain)
        if (!state.visible) continue
        const p0 = dot.message.is_p0
        ctx.globalAlpha = state.alpha
        ctx.fillStyle = p0 ? p0Color : otherColor
        ctx.beginPath()
        ctx.arc(state.x, state.y, p0 ? 3 : 2.4, 0, Math.PI * 2)
        ctx.fill()
        if (state.ring) {
          ctx.strokeStyle = p0Color
          ctx.lineWidth = 1.25
          ctx.beginPath()
          ctx.arc(state.x, state.y, 6, 0, Math.PI * 2)
          ctx.stroke()
        }
      }

      const pointer = pointerRef.current
      if (pointer && hoverRef.current) {
        const { x, y } = hoverRef.current
        ctx.globalAlpha = 0.55
        ctx.strokeStyle = inkColor
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(pointer.x, pointer.y)
        ctx.lineTo(x, y)
        ctx.stroke()
        ctx.beginPath()
        ctx.arc(x, y, 7, 0, Math.PI * 2)
        ctx.stroke()
      }
    }
    drawRef.current = draw
    draw()
  }, [layout, dots, domain, theme])

  // The loop.
  useEffect(() => {
    if (!running) {
      drawRef.current()
      countsRef.current(countsAt(dots, elapsedRef.current))
      return
    }
    let frame = 0
    let last = performance.now()
    let lastCounts = 0
    const tick = (now: number) => {
      const dt = Math.min(now - last, 64)
      last = now
      elapsedRef.current = (elapsedRef.current + dt) % LOOP_MS
      drawRef.current()
      if (now - lastCounts >= 1000 / COUNTER_MAX_HZ) {
        lastCounts = now
        countsRef.current(countsAt(dots, elapsedRef.current))
      }
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [running, dots])

  const pick = (x: number, y: number): Hover | null => {
    if (!layout) return null
    const at = elapsedRef.current
    let best: Hover | null = null
    let bestDist = 30 * 30
    for (const dot of dots) {
      const state = dotAt(dot, at, layout, domain)
      let px = state.x
      const py = state.y
      if (!state.visible || state.alpha < 0.3) {
        if (at < FINAL_MS) continue
        // History scatter in the settled frame.
        px = (dot.spawnAt / PLAY_MS) * (layout.gateX - 8) + 4
      }
      const d = (px - x) ** 2 + (py - y) ** 2
      if (d < bestDist) {
        bestDist = d
        best = { message: dot.message, x: px, y: py }
      }
    }
    return best
  }

  return (
    <div
      ref={wrapRef}
      className="absolute inset-0"
      onPointerMove={(event) => {
        if (event.pointerType === 'touch') return
        // The canvas fills this box, so its own offsets are the point; no rectangle to measure or keep fresh.
        const p = { x: event.nativeEvent.offsetX, y: event.nativeEvent.offsetY }
        pointerRef.current = p
        const found = pick(p.x, p.y)
        hoverRef.current = found
        setHover(found)
        drawRef.current()
      }}
      onPointerLeave={() => {
        pointerRef.current = null
        hoverRef.current = null
        setHover(null)
        drawRef.current()
      }}
    >
      <canvas ref={canvasRef} aria-hidden="true" className="block size-full [contain:strict]" />
      {hover && layout ? <HoverCard hover={hover} layout={layout} /> : null}
    </div>
  )
}

function HoverCard({ hover, layout }: { hover: Hover; layout: FlowLayout }) {
  const { message } = hover
  const left = hover.x > layout.width / 2
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute z-10 w-64 rounded-md border border-input bg-surface-raised p-3 text-left"
      style={{
        // Room for the tallest card: four lines of text and a class name that wraps.
        top: Math.max(Math.min(hover.y - 20, layout.height - 184), 4),
        ...(left ? { right: layout.width - hover.x + 14 } : { left: hover.x + 14 }),
      }}
    >
      <p className="line-clamp-4 text-sm text-ink">{decodeEntities(message.text)}</p>
      <p className="mt-2 flex flex-wrap gap-x-3 font-mono text-xs text-ink-dim tabular-nums">
        <span>score {score(message.g)}</span>
        <span className={message.is_p0 ? 'text-emergency' : undefined}>
          {message.is_p0 ? 'urgent' : 'not urgent'} ({message.label.replace(/_/g, ' ')})
        </span>
        <span>{message.passed ? 'read by people' : 'set aside'}</span>
      </p>
    </div>
  )
}

