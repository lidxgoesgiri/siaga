import { ArrowUpRight } from 'lucide-react'
import { useEffect, useRef, type ReactNode } from 'react'
import { Link } from 'react-router'
import { SiagaLogo } from '@/shared/components/SiagaLogo'
import { HERO_MAX_DPR } from '@/shared/motion/tokens'
import { readToken } from '@/shared/styles/read-token'
import { useTheme } from '@/shared/theme/theme'
import { useMotion } from '../hooks/useMotion'
import { CONSOLE_HREF, LINKS } from '../links'

const WORD = 'siaga'
const FONT = '600 1000px "Barlow Condensed"'
const PUSH_RADIUS = 36
const PUSH = 10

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
 * The word "siaga" as halftone dots in the quiet text gray, centered in a box at most 120px tall.
 * The dots come in from below, left to right, as the footer scrolls into view, and go back out
 * when it scrolls away. They step aside from the pointer and spring back. With reduced motion the
 * word is simply there. Decorative: the logo above it carries the name.
 */
function HalftoneWordmark() {
  const wrapRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const repaintRef = useRef(() => {})
  const { reducedMotion } = useMotion()
  const { theme } = useTheme()

  useEffect(() => {
    const wrap = wrapRef.current
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!wrap || !canvas || !ctx) return
    let color = readToken('--ink-dim', '#9AA3AF')
    // The box in page coordinates and the screen height, read when something resizes and never
    // while scrolling.
    let box = { left: 0, top: 0, width: 0, height: 0 }
    let screenHeight = 0
    let ink: Ink | null = null
    let dots: Dot[] = []
    let progress = reducedMotion ? 1 : 0
    let pointer: { x: number; y: number } | null = null
    let springing = false
    let frame = 0
    let visible = false
    let started = false
    let cancelled = false

    /** Reads the box again. True when its size changed, so the dots have to be sampled again. */
    const measure = () => {
      const { left, top, width, height } = wrap.getBoundingClientRect()
      const changed = width !== box.width || height !== box.height
      box = { left: left + window.scrollX, top: top + window.scrollY, width, height }
      screenHeight = window.innerHeight
      return changed
    }

    const sample = () => {
      const { width, height } = box
      if (!ink || width < 1 || height < 1) return
      const dpr = Math.min(window.devicePixelRatio || 1, HERO_MAX_DPR)
      canvas.width = Math.max(1, Math.round(width * dpr))
      canvas.height = Math.max(1, Math.round(height * dpr))

      // The word scaled so its ink fits the box, drawn once off screen to sample.
      const inkWidth = ink.left + ink.right
      const inkHeight = ink.ascent + ink.descent
      const scale = Math.min(width / inkWidth, height / inkHeight)
      const off = document.createElement('canvas')
      off.width = Math.ceil(width)
      off.height = Math.ceil(height)
      const octx = off.getContext('2d', { willReadFrequently: true })
      if (!octx) return
      octx.font = `600 ${1000 * scale}px "Barlow Condensed"`
      octx.textAlign = 'left'
      octx.textBaseline = 'alphabetic'
      octx.fillStyle = '#fff'
      octx.fillText(
        WORD,
        (width - inkWidth * scale) / 2 + ink.left * scale,
        (height - inkHeight * scale) / 2 + ink.ascent * scale,
      )
      const data = octx.getImageData(0, 0, off.width, off.height).data

      // About 28 dots over the height, so a letter stem is at least two dots wide.
      const target = Math.max(3, height / 28)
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
      const scale = canvas.width / Math.max(box.width, 1)
      ctx.setTransform(scale, 0, 0, scale, 0, 0)
      ctx.clearRect(0, 0, box.width, box.height)
      ctx.globalAlpha = 0.72
      ctx.fillStyle = color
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

    repaintRef.current = () => {
      color = readToken('--ink-dim', '#9AA3AF')
      draw()
    }

    const readProgress = () => {
      if (reducedMotion) return 1
      // 0 when the top of the word reaches the bottom of the screen, 1 when its bottom does.
      return Math.min(1, Math.max(0, (window.scrollY + screenHeight - box.top) / Math.max(box.height, 1)))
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
      pointer = { x: event.pageX - box.left, y: event.pageY - box.top }
      springing = true
      kick()
    }
    const onLeave = () => {
      pointer = null
      springing = true
      kick()
    }
    const onResize = () => {
      const changed = measure()
      progress = readProgress()
      if (changed) sample()
      else draw()
    }

    const resize = new ResizeObserver(onResize)
    // Once the word comes near the screen: sampling it is too much work for a page that just opened.
    const start = () => {
      started = true
      void document.fonts
        .load(FONT)
        .catch(() => undefined)
        .then(() => {
          if (cancelled) return
          ink = measureInk()
          measure()
          progress = readProgress()
          sample()
        })
      // The page is watched too: a section that opens or loads above moves the footer.
      resize.observe(wrap)
      resize.observe(document.body)
      window.addEventListener('resize', onResize)
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        visible = entry.isIntersecting
        if (!visible) return
        if (!started) start()
        kick()
      },
      { rootMargin: '0px 0px 25% 0px' },
    )
    io.observe(wrap)
    if (!reducedMotion) {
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
      window.removeEventListener('resize', onResize)
      canvas.removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerleave', onLeave)
    }
  }, [reducedMotion])

  // A new theme changes the color of the dots, not where they are.
  useEffect(() => repaintRef.current(), [theme])

  return (
    <div
      ref={wrapRef}
      data-testid="footer-wordmark"
      aria-hidden="true"
      className="relative mx-auto h-[clamp(56px,9vw,120px)] max-h-[120px] w-full max-w-[260px] sm:max-w-[300px]"
    >
      <canvas ref={canvasRef} className="absolute inset-0 block size-full" />
    </div>
  )
}

const linkClass =
  'inline-flex min-h-7 items-center gap-1 text-sm text-ink underline-offset-4 hover:underline pointer-coarse:min-h-11'

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="mb-2 text-sm font-semibold text-ink-dim">{title}</h2>
      <ul className="flex flex-col gap-1 pointer-coarse:gap-0">{children}</ul>
    </div>
  )
}

/** A page of this site, or a section of this page. */
function SiteLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <li>
      <a className={linkClass} href={href}>
        {children}
      </a>
    </li>
  )
}

function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <li>
      <a className={linkClass} href={href} target="_blank" rel="noopener noreferrer">
        {children}
        <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-ink-dim" />
      </a>
    </li>
  )
}

/** Outside <main>, on an opaque canvas, so the backdrop never shows through it. */
export function Footer({ onIntent }: { /** As in Nav: the sections should load. */ onIntent?: () => void }) {
  return (
    <footer className="relative z-10 border-t border-border bg-canvas">
      <div className="mx-auto max-w-6xl px-4 pt-14 pb-10 sm:px-6 lg:px-8">
        <div className="grid gap-10 md:grid-cols-[minmax(0,1.45fr)_repeat(3,minmax(0,1fr))]">
          <div className="flex flex-col items-start gap-4">
            <SiagaLogo size="md" />
            <p className="max-w-xs text-sm text-ink-dim">
              Disaster-message triage with calibrated recall bounds, checked live.
            </p>
            <p className="rounded-md border border-border bg-surface px-3 py-2 text-xs text-ink-dim">
              Research demo, not an emergency service.
            </p>
          </div>
          <nav
            aria-label="Footer"
            className="grid grid-cols-2 gap-x-6 gap-y-8 sm:grid-cols-3 md:col-span-3"
            onPointerOver={onIntent}
            onFocus={onIntent}
            onClick={onIntent}
          >
            <Group title="Product">
              <li>
                <Link className={linkClass} to={CONSOLE_HREF} viewTransition>
                  Open live console
                </Link>
              </li>
              <SiteLink href="#how-it-works">How it works</SiteLink>
              <SiteLink href="#guarantee">Guarantee</SiteLink>
              <SiteLink href="#evidence">Evidence</SiteLink>
              {LINKS.video ? <ExternalLink href={LINKS.video}>Demo video</ExternalLink> : null}
            </Group>
            <Group title="Project">
              <ExternalLink href={LINKS.repo}>Repository</ExternalLink>
              <ExternalLink href={LINKS.readme}>Documentation</ExternalLink>
              <ExternalLink href={LINKS.preregistration}>Pre-registration</ExternalLink>
              <ExternalLink href={LINKS.credits}>Credits</ExternalLink>
            </Group>
            <Group title="Data and agents">
              <ExternalLink href={LINKS.humaid}>HumAID dataset</ExternalLink>
              <ExternalLink href={LINKS.humaidLicense}>CC BY-NC-SA 4.0</ExternalLink>
              <SiteLink href="/llms.txt">Agent guide</SiteLink>
            </Group>
          </nav>
        </div>

        <div className="mt-10 border-t border-border/70 pt-8">
          <HalftoneWordmark />
        </div>

        <div className="mt-8 flex flex-col gap-2 border-t border-border pt-6 text-xs text-ink-dim sm:flex-row sm:items-center sm:justify-between">
          <p>Built by Ida Bagus Giri Krisnabhawa · Dec 2026</p>
          <p>Labeled tweets from HumAID under CC BY-NC-SA 4.0</p>
        </div>
      </div>
    </footer>
  )
}
