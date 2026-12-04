import { useEffect, useRef } from 'react'
import { Link } from 'react-router'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { HERO_MAX_DPR } from '@/shared/motion/tokens'
import { LINKS } from '../links'

const WORD = 'siaga'
const FONT_FAMILY = '"Barlow Condensed"'
const SIGNAL = '#FFD23F'
const PUSH_RADIUS = 70
const PUSH = 22

interface Dot {
  x: number
  y: number
  r: number
  dx: number
  dy: number
  vx: number
  vy: number
}

/**
 * The word "siaga" as halftone dots in signal yellow. Dots step aside from the pointer and spring
 * back. Nothing moves on its own: the frame loop runs only while some dot is displaced.
 */
function HalftoneWordmark() {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const { reducedMotion } = useMotionPreference()

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!wrap || !canvas || !ctx) return
    let dots: Dot[] = []
    let width = 0
    let height = 0
    let pointer: { x: number; y: number } | null = null
    let frame = 0
    let cancelled = false

    const sample = () => {
      const rect = wrap.getBoundingClientRect()
      width = rect.width
      height = rect.height
      const dpr = Math.min(window.devicePixelRatio || 1, HERO_MAX_DPR)
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))
      const step = width < 640 ? 6 : 8
      const off = document.createElement('canvas')
      off.width = Math.ceil(width)
      off.height = Math.ceil(height)
      const octx = off.getContext('2d')
      if (!octx) return
      const fontSize = height * 1.12
      octx.font = `600 ${fontSize}px ${FONT_FAMILY}`
      octx.textAlign = 'center'
      octx.textBaseline = 'alphabetic'
      octx.fillStyle = '#fff'
      octx.fillText(WORD, width / 2, height * 0.86, width * 0.98)
      const data = octx.getImageData(0, 0, off.width, off.height).data
      const next: Dot[] = []
      for (let y = step / 2; y < height; y += step) {
        for (let x = step / 2; x < width; x += step) {
          // Coverage over the cell decides the dot size.
          let sum = 0
          let n = 0
          for (let sy = -1; sy <= 1; sy++) {
            for (let sx = -1; sx <= 1; sx++) {
              const px = Math.min(off.width - 1, Math.max(0, Math.round(x + (sx * step) / 3)))
              const py = Math.min(off.height - 1, Math.max(0, Math.round(y + (sy * step) / 3)))
              sum += data[(py * off.width + px) * 4 + 3]
              n += 1
            }
          }
          const coverage = sum / (n * 255)
          if (coverage < 0.08) continue
          next.push({ x, y, r: (step / 2) * Math.sqrt(coverage) * 0.95, dx: 0, dy: 0, vx: 0, vy: 0 })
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
      for (const d of dots) {
        ctx.beginPath()
        ctx.arc(d.x + d.dx, d.y + d.dy, d.r, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    const step = () => {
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
      draw()
      frame = moving ? requestAnimationFrame(step) : 0
    }

    const kick = () => {
      if (frame === 0) frame = requestAnimationFrame(step)
    }

    const onMove = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top }
      kick()
    }
    const onLeave = () => {
      pointer = null
      kick()
    }

    void document.fonts
      .load(`600 200px ${FONT_FAMILY}`)
      .catch(() => undefined)
      .then(() => {
        if (!cancelled) sample()
      })
    const observer = new ResizeObserver(() => sample())
    observer.observe(wrap)
    if (!reducedMotion) {
      canvas.addEventListener('pointermove', onMove)
      canvas.addEventListener('pointerleave', onLeave)
    }
    return () => {
      cancelled = true
      observer.disconnect()
      cancelAnimationFrame(frame)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerleave', onLeave)
    }
  }, [reducedMotion])

  return (
    <div ref={wrapRef} className="relative h-[22vw] max-h-64 min-h-24 w-full">
      <canvas ref={canvasRef} aria-hidden="true" className="block size-full" />
      <span className="sr-only">siaga</span>
    </div>
  )
}

const linkClass = 'text-ink transition-colors duration-(--dur-micro) hover:text-signal'

export function Footer() {
  return (
    <footer className="border-t border-border pt-16 pb-10">
      <div className="mx-auto flex max-w-6xl flex-col gap-12 px-4 sm:px-6 lg:px-8">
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
                <a className={linkClass} href={LINKS.humaidLicense}>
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

        <HalftoneWordmark />

        <div className="flex flex-col gap-1 border-t border-border pt-6 text-sm text-ink-dim sm:flex-row sm:justify-between">
          <p>Team Siaga. Built Dec 1–7, 2026.</p>
          <p className="text-ink">Research demo, not an emergency service.</p>
        </div>
      </div>
    </footer>
  )
}
