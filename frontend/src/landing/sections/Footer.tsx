import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { useMotion } from '../hooks/useMotion'
import { HERO_MAX_DPR } from '@/shared/motion/tokens'
import { LINKS } from '../links'

const WORD = 'siaga'
const FONT = '600 1000px "Barlow Condensed"'
const SIGNAL = '#FFD23F'
const PUSH_RADIUS = 80
const PUSH = 24
/** Width over height of the word's ink in Barlow Condensed 600, until the font is measured. */
const FALLBACK_RATIO = 1.96

interface Ink {
  /** Distances from the alphabetic baseline origin to the ink edges, at the 1000px reference size. */
  left: number
  right: number
  ascent: number
  descent: number
}

interface Dot {
  /** Home position and radius. */
  x: number
  y: number
  r: number
  /** Offset from home and its velocity, for the pointer spring. */
  dx: number
  dy: number
  vx: number
  vy: number
  /** Where along the scroll the dot starts to come in (0 to 1), and from where. */
  delay: number
  sx: number
  sy: number
}

/** A number in [0, 1) that is always the same for the same inputs. */
function seeded(a: number, b: number): number {
  const h = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453
  return h - Math.floor(h)
}

function measureInk(): Ink | null {
  const ctx = document.createElement('canvas').getContext('2d')
  if (!ctx) return null
  ctx.font = FONT
  const m = ctx.measureText(WORD)
  const ink = {
    left: m.actualBoundingBoxLeft,
    right: m.actualBoundingBoxRight,
    ascent: m.actualBoundingBoxAscent,
    descent: m.actualBoundingBoxDescent,
  }
  return ink.left + ink.right > 0 && ink.ascent + ink.descent > 0 ? ink : null
}

/**
 * The word "siaga" as halftone dots in signal yellow, exactly as wide as the footer: the ink of
 * the first and last letter touches the page gutters, and the box is as tall as the ink. The dots
 * come in from below, left to right, as the footer scrolls into view, and go back out when it
 * scrolls away. They step aside from the pointer and spring back. With reduced motion the word is
 * simply there.
 */
function HalftoneWordmark() {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const { reducedMotion } = useMotion()
  const [ratio, setRatio] = useState(FALLBACK_RATIO)

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!wrap || !canvas || !ctx) return
    let ink: Ink | null = null
    let dots: Dot[] = []
    let width = 0
    let height = 0
    let progress = reducedMotion ? 1 : 0
    let pointer: { x: number; y: number } | null = null
    let springing = false
    let frame = 0
    let visible = false
    let cancelled = false

    const sample = () => {
      if (!ink) return
      const rect = wrap.getBoundingClientRect()
      width = rect.width
      height = rect.height
      if (width < 1 || height < 1) return
      const dpr = Math.min(window.devicePixelRatio || 1, HERO_MAX_DPR)
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))

      // The word scaled so its ink spans the box exactly, drawn once off screen to sample.
      const scale = width / (ink.left + ink.right)
      const off = document.createElement('canvas')
      off.width = Math.ceil(width)
      off.height = Math.ceil(height)
      const octx = off.getContext('2d', { willReadFrequently: true })
      if (!octx) return
      octx.font = `600 ${1000 * scale}px "Barlow Condensed"`
      octx.textAlign = 'left'
      octx.textBaseline = 'alphabetic'
      octx.fillStyle = '#fff'
      octx.fillText(WORD, ink.left * scale, ink.ascent * scale)
      const data = octx.getImageData(0, 0, off.width, off.height).data

      // A grid that tiles the box exactly, so the outer dots sit on the edges.
      const target = Math.min(14, Math.max(6, Math.round(width / 150)))
      const cols = Math.max(1, Math.round(width / target))
      const rows = Math.max(1, Math.round(height / target))
      const sx = width / cols
      const sy = height / rows
      const cell = Math.min(sx, sy)
      const next: Dot[] = []
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          const x = (col + 0.5) * sx
          const y = (row + 0.5) * sy
          // Coverage over the cell decides the dot size.
          let sum = 0
          for (let j = -1; j <= 1; j++) {
            for (let i = -1; i <= 1; i++) {
              const px = Math.min(off.width - 1, Math.max(0, Math.round(x + (i * sx) / 3)))
              const py = Math.min(off.height - 1, Math.max(0, Math.round(y + (j * sy) / 3)))
              sum += data[(py * off.width + px) * 4 + 3]
            }
          }
          const coverage = sum / (9 * 255)
          if (coverage < 0.08) continue
          const a = seeded(col, row)
          const b = seeded(row + 0.5, col + 0.25)
          next.push({
            x,
            y,
            r: (cell / 2) * Math.sqrt(coverage) * 0.95,
            dx: 0,
            dy: 0,
            vx: 0,
            vy: 0,
            delay: 0.45 * (x / width) + 0.1 * a,
            sx: (a - 0.5) * cell * 6,
            sy: cell * (5 + 10 * b),
          })
        }
      }
      dots = next
      draw()
    }

    const draw = () => {
      const scale = canvas.width / Math.max(width, 1)
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.clearRect(0, 0, width, height)
      ctx.fillStyle = SIGNAL
      ctx.beginPath()
      for (const d of dots) {
        // Each dot arrives over 45% of the scroll range, after its own delay, easing out.
        const local = Math.min(1, Math.max(0, (progress - d.delay) / 0.45))
        const t = 1 - (1 - local) ** 3
        const r = d.r * t
        if (r < 0.2) continue
        const x = d.x + d.dx + (1 - t) * d.sx
        const y = d.y + d.dy + (1 - t) * d.sy
        ctx.moveTo(x + r, y)
        ctx.arc(x, y, r, 0, Math.PI * 2)
      }
      ctx.fill()
    }

    const readProgress = () => {
      if (reducedMotion) return 1
      const rect = wrap.getBoundingClientRect()
      // 0 when the top of the word reaches the bottom of the screen, 1 when its bottom does.
      return Math.min(1, Math.max(0, (window.innerHeight - rect.top) / Math.max(rect.height, 1)))
    }

    const spring = () => {
      let moving = false
      for (const d of dots) {
        let tx = 0
        let ty = 0
        if (pointer) {
          const ox = d.x - pointer.x
          const oy = d.y - pointer.y
          const dist = Math.hypot(ox, oy)
          if (dist < PUSH_RADIUS && dist > 0.01) {
            const f = (1 - dist / PUSH_RADIUS) ** 2 * PUSH
            tx = (ox / dist) * f
            ty = (oy / dist) * f
          }
        }
        // Damped spring toward the target offset.
        d.vx = (d.vx + (tx - d.dx) * 0.18) * 0.72
        d.vy = (d.vy + (ty - d.dy) * 0.18) * 0.72
        d.dx += d.vx
        d.dy += d.vy
        if (Math.abs(d.dx - tx) > 0.05 || Math.abs(d.dy - ty) > 0.05 || Math.abs(d.vx) > 0.05 || Math.abs(d.vy) > 0.05) {
          moving = true
        }
      }
      return moving
    }

    // One frame loop for the scroll and the pointer; it stops once nothing changes.
    const tick = () => {
      frame = 0
      const before = progress
      progress = readProgress()
      if (springing) springing = spring()
      draw()
      if (springing || progress !== before) frame = requestAnimationFrame(tick)
    }
    const kick = () => {
      if (frame === 0) frame = requestAnimationFrame(tick)
    }

    const onScroll = () => {
      if (visible) kick()
    }
    const onMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      springing = true
      kick()
    }
    const onLeave = () => {
      pointer = null
      springing = true
      kick()
    }

    void document.fonts
      .load(FONT)
      .catch(() => undefined)
      .then(() => {
        if (cancelled) return
        ink = measureInk()
        if (!ink) return
        const measured = (ink.left + ink.right) / (ink.ascent + ink.descent)
        // A new ratio resizes the box, and the observer below samples again.
        setRatio(measured)
        progress = readProgress()
        sample()
      })
    const resize = new ResizeObserver(() => sample())
    resize.observe(wrap)
    const io = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting
        if (visible) kick()
      },
      { rootMargin: '0px 0px 25% 0px' },
    )
    if (!reducedMotion) {
      io.observe(wrap)
      window.addEventListener('scroll', onScroll, { passive: true })
      canvas.addEventListener('pointermove', onMove)
      canvas.addEventListener('pointerleave', onLeave)
    }
    return () => {
      cancelled = true
      resize.disconnect()
      io.disconnect()
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', onScroll)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerleave', onLeave)
    }
  }, [reducedMotion])

  return (
    <div ref={wrapRef} className="relative w-full" style={{ aspectRatio: ratio }}>
      <canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 block size-full" />
      <span className="sr-only">siaga</span>
    </div>
  )
}

const linkClass = 'text-ink underline-offset-4 hover:underline'

export function Footer() {
  return (
    <footer className="border-t border-border px-4 pt-16 pb-8 sm:px-6 sm:pt-20 lg:px-8">
      <div className="grid gap-10 text-sm sm:grid-cols-3">
        <nav aria-label="Project">
          <h2 className="mb-3 font-semibold text-ink-dim">Project</h2>
          <ul className="flex flex-col gap-2">
            <li>
              <a className={linkClass} href={LINKS.repo}>
                Repository
              </a>
            </li>
            <li>
              <a className={linkClass} href={LINKS.readme}>
                README
              </a>
            </li>
            <li>
              <a className={linkClass} href={LINKS.preregistration}>
                Pre-registration
              </a>
            </li>
            <li>
              <a className={linkClass} href={LINKS.credits}>
                CREDITS.md
              </a>
            </li>
          </ul>
        </nav>
        <nav aria-label="Data">
          <h2 className="mb-3 font-semibold text-ink-dim">Data</h2>
          <ul className="flex flex-col gap-2">
            <li>
              <a className={linkClass} href={LINKS.humaid}>
                HumAID dataset
              </a>
            </li>
            <li className="text-ink-dim">
              Labeled tweets used under{' '}
              <a className="text-ink underline underline-offset-4" href={LINKS.humaidLicense}>
                CC BY-NC-SA 4.0
              </a>
            </li>
          </ul>
        </nav>
        <nav aria-label="Demo">
          <h2 className="mb-3 font-semibold text-ink-dim">Demo</h2>
          <ul className="flex flex-col gap-2">
            <li>
              <Link className={linkClass} to="/console" viewTransition>
                Open console
              </Link>
            </li>
            {LINKS.video ? (
              <li>
                <a className={linkClass} href={LINKS.video}>
                  Demo video
                </a>
              </li>
            ) : null}
          </ul>
        </nav>
      </div>

      <div className="mt-16 sm:mt-20">
        <HalftoneWordmark />
      </div>

      <div className="mt-8 flex flex-col gap-1 border-t border-border pt-6 text-sm text-ink-dim sm:flex-row sm:justify-between">
        <p>Built by Ida Bagus Giri Krisnabhawa.</p>
        <p className="text-ink">Research demo, not an emergency service.</p>
      </div>
    </footer>
  )
}
