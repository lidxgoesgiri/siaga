import { m } from 'motion/react'
import type { EventStats } from '@/contract'
import { useMotionPreference } from '@/shared/motion/motion-preference'
import { CountUp } from '../components/CountUp'
import { count } from '../data/format'
import { useElementSize } from '../hooks/useElementSize'

const HEIGHT = 260
const PAD = { top: 28, right: 16, bottom: 30, left: 40 }

function niceMax(value: number): number {
  if (value <= 0) return 1
  const exp = Math.pow(10, Math.floor(Math.log10(value)))
  const steps = [1, 2, 2.5, 5, 10]
  for (const step of steps) if (step * exp >= value) return step * exp
  return 10 * exp
}

function hourLabel(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', hourCycle: 'h23', minute: '2-digit', timeZone: 'UTC' })
}

/**
 * Labeled tweets per hour in one event. The line draws up to its peak, a dot lands on the peak
 * and the peak count counts up; the rest of the line follows. P0 tweets per hour sit underneath
 * as red bars. Rebuilt from the technique of a "peak chart" reference, with no demo data.
 */
export function PeakChart({ stats }: { stats: EventStats }) {
  const [ref, { width }] = useElementSize<HTMLDivElement>()
  const { reducedMotion } = useMotionPreference()
  const values = stats.per_hour
  const p0 = stats.per_hour_p0
  const n = values.length
  const peakIndex = values.reduce((best, v, i) => (v > values[best] ? i : best), 0)
  const peak = values[peakIndex] ?? 0
  const yMax = niceMax(peak * 1.1)
  const innerW = Math.max(width - PAD.left - PAD.right, 10)
  const innerH = HEIGHT - PAD.top - PAD.bottom
  const x = (i: number) => PAD.left + (n <= 1 ? 0 : (i / (n - 1)) * innerW)
  const y = (v: number) => PAD.top + innerH - (v / yMax) * innerH
  const toPeak = values
    .slice(0, peakIndex + 1)
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)
    .join('')
  const afterPeak = values
    .slice(peakIndex)
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i + peakIndex).toFixed(1)},${y(v).toFixed(1)}`)
    .join('')
  const barW = Math.max(1, innerW / Math.max(n, 1) - 1)
  const draw = !reducedMotion
  const peakLeft = x(peakIndex) > PAD.left + innerW * 0.6

  return (
    <div ref={ref} className="relative w-full" style={{ height: HEIGHT }}>
      {width > 0 ? (
        <svg width={width} height={HEIGHT} role="img" aria-labelledby="peak-chart-title" className="block">
          <title id="peak-chart-title">
            Labeled tweets per hour in {stats.event_name}, peaking at {count(peak)} in the hour starting{' '}
            {hourLabel(stats.hour_labels[peakIndex])} UTC.
          </title>
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={PAD.left} x2={PAD.left + innerW} y1={y(yMax * f)} y2={y(yMax * f)} stroke="#2A3039" />
              <text x={PAD.left - 8} y={y(yMax * f) + 4} textAnchor="end" className="fill-ink-dim font-mono text-[11px]">
                {count(yMax * f)}
              </text>
            </g>
          ))}
          {p0.map((v, i) =>
            v > 0 ? (
              <rect key={i} x={x(i) - barW / 2} y={y(v)} width={barW} height={y(0) - y(v)} fill="#FF5B3A" opacity={0.75} />
            ) : null,
          )}
          {draw ? (
            <>
              <m.path
                d={toPeak}
                fill="none"
                stroke="#5CC8E0"
                strokeWidth={2}
                strokeLinejoin="round"
                initial={{ pathLength: 0 }}
                whileInView={{ pathLength: 1 }}
                viewport={{ once: true, margin: '0px 0px -15% 0px' }}
                transition={{ duration: 1.4, ease: [0.65, 0, 0.35, 1] }}
              />
              <m.path
                d={afterPeak}
                fill="none"
                stroke="#5CC8E0"
                strokeWidth={2}
                strokeLinejoin="round"
                initial={{ opacity: 0 }}
                whileInView={{ opacity: 1 }}
                viewport={{ once: true, margin: '0px 0px -15% 0px' }}
                transition={{ duration: 0.5, delay: 1.5 }}
              />
              <m.circle
                cx={x(peakIndex)}
                cy={y(peak)}
                r={4.5}
                fill="#5CC8E0"
                initial={{ opacity: 0, scale: 0 }}
                whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true, margin: '0px 0px -15% 0px' }}
                transition={{ duration: 0.36, delay: 1.35 }}
                style={{ transformOrigin: `${x(peakIndex)}px ${y(peak)}px` }}
              />
            </>
          ) : (
            <>
              <path d={toPeak + afterPeak} fill="none" stroke="#5CC8E0" strokeWidth={2} strokeLinejoin="round" />
              <circle cx={x(peakIndex)} cy={y(peak)} r={4.5} fill="#5CC8E0" />
            </>
          )}
          <text x={PAD.left} y={HEIGHT - 8} className="fill-ink-dim text-[11px]">
            {hourLabel(stats.hour_labels[0])}
          </text>
          <text x={PAD.left + innerW} y={HEIGHT - 8} textAnchor="end" className="fill-ink-dim text-[11px]">
            {hourLabel(stats.hour_labels[n - 1])} UTC
          </text>
        </svg>
      ) : null}
      {width > 0 ? (
        <div
          className="pointer-events-none absolute text-sm"
          style={{
            top: Math.max(y(peak) - 26, 0),
            ...(peakLeft ? { right: width - x(peakIndex) + 12 } : { left: x(peakIndex) + 12 }),
          }}
          aria-hidden="true"
        >
          <span className="font-mono text-lg font-medium text-verify tabular-nums">
            <CountUp value={peak} format={count} duration={1.3} />
          </span>
          <span className="ml-1.5 text-ink-dim">in the peak hour</span>
        </div>
      ) : null}
    </div>
  )
}
