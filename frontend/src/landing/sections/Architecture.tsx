import { useId } from 'react'
import { Section } from '../components/Section'
import { SectionHeading } from '../components/SectionHeading'
import { Reveal } from '../components/Reveal'

interface Node {
  id: string
  title: string
  detail: string
  x: number
  y: number
  tone?: 'gate' | 'side' | 'audit'
}

const W = 156
const H = 76

const NODES: Node[] = [
  { id: 'sources', title: 'Posts', detail: 'replay or API', x: 10, y: 70 },
  { id: 'ingest', title: 'axum ingest', detail: 'dedup, idempotency', x: 189, y: 70 },
  { id: 'queue', title: 'Postgres queue', detail: 'SKIP LOCKED', x: 368, y: 70 },
  { id: 'gate', title: 'Gate worker', detail: 'ONNX embed, τ₀ τ₁', x: 546, y: 70, tone: 'gate' },
  { id: 'sse', title: 'SSE stream', detail: 'decisions, bound', x: 725, y: 70 },
  { id: 'console', title: 'Console', detail: 'queue and summary', x: 904, y: 70 },
  { id: 'audit', title: 'Audit sample', detail: '3% under the line', x: 368, y: 240, tone: 'audit' },
  { id: 'llm', title: 'LLM extraction', detail: 'Adaption, breaker', x: 725, y: 240, tone: 'side' },
]

const byId = Object.fromEntries(NODES.map((n) => [n.id, n])) as Record<string, Node>

function right(n: Node) {
  return [n.x + W, n.y + H / 2] as const
}
function left(n: Node) {
  return [n.x, n.y + H / 2] as const
}
function bottom(n: Node, dx = 0) {
  return [n.x + W / 2 + dx, n.y + H] as const
}
function top(n: Node, dx = 0) {
  return [n.x + W / 2 + dx, n.y] as const
}

function straight(a: readonly [number, number], b: readonly [number, number]) {
  return `M${a[0]},${a[1]} L${b[0]},${b[1]}`
}
function elbow(a: readonly [number, number], b: readonly [number, number]) {
  const midY = (a[1] + b[1]) / 2
  return `M${a[0]},${a[1]} C${a[0]},${midY} ${b[0]},${midY} ${b[0]},${b[1]}`
}

const WIRES: { d: string; tone?: 'audit' | 'side' }[] = [
  { d: straight(right(byId.sources), left(byId.ingest)) },
  { d: straight(right(byId.ingest), left(byId.queue)) },
  { d: straight(right(byId.queue), left(byId.gate)) },
  { d: straight(right(byId.gate), left(byId.sse)) },
  { d: straight(right(byId.sse), left(byId.console)) },
  { d: elbow(bottom(byId.gate, -30), top(byId.audit, 30)), tone: 'audit' },
  { d: elbow(bottom(byId.gate, 30), top(byId.llm, -30)), tone: 'side' },
  { d: straight(top(byId.llm, 20), bottom(byId.sse, 20)), tone: 'side' },
]

const STEPS = [
  ['Posts', 'arrive from the replay or the ingest API.'],
  ['axum ingest', 'drops duplicates and stores each post once, keyed by an idempotency key.'],
  ['Postgres queue', 'hands posts to workers with FOR UPDATE SKIP LOCKED, so workers never take the same post.'],
  [
    'Gate worker',
    'embeds each post with fastembed (ONNX, the same model as training), scores it with logistic regression, and compares the scores with the calibrated thresholds τ0 and τ1.',
  ],
  ['Audit sample', 'takes 3% of the posts under the line at random for labeling, so misses can be counted live.'],
  [
    'LLM extraction',
    'reads the likely urgent posts for needs, places and head counts through Adaption. Gemini, Groq and OpenRouter stand in when it cannot answer, each behind its own circuit breaker. The LLM can promote a post, never demote one.',
  ],
  ['SSE stream', 'pushes every decision and the guarantee status to the browser.'],
  ['Console', 'shows the queue, most likely urgent first, and the summary below the line.'],
] as const

/** Drawn at its own size inside the page column, so its 12px labels are 12px on screen. */
function Diagram() {
  const arrow = useId()
  return (
    <svg viewBox="0 60 1070 266" className="h-auto w-full" aria-hidden="true">
      <defs>
        {(['audit', 'data'] as const).map((tone) => (
          <marker
            key={tone}
            id={`${arrow}-${tone}`}
            viewBox="0 0 8 8"
            refX={8}
            refY={4}
            markerWidth={8}
            markerHeight={8}
            markerUnits="userSpaceOnUse"
            orient="auto"
          >
            <path d="M0,0 L8,4 L0,8 Z" fill={tone === 'audit' ? 'var(--verify)' : 'var(--ink-dim)'} />
          </marker>
        ))}
      </defs>
      {WIRES.map((wire, i) => (
        <g key={i}>
          <path
            d={wire.d}
            fill="none"
            stroke={wire.tone === 'audit' ? 'var(--verify)' : 'var(--input)'}
            strokeOpacity={wire.tone === 'audit' ? 0.45 : undefined}
            strokeWidth={1.5}
            strokeDasharray={wire.tone === 'side' ? '4 4' : undefined}
            markerEnd={`url(#${arrow}-${wire.tone === 'audit' ? 'audit' : 'data'})`}
          />
          <path
            d={wire.d}
            fill="none"
            pathLength={120}
            className="landing-packet"
            stroke={wire.tone === 'audit' ? 'var(--verify)' : 'var(--ink)'}
            strokeWidth={3}
            strokeLinecap="round"
            style={{ animationDelay: `${i * -0.3}s` }}
          />
        </g>
      ))}
      {NODES.map((node) => (
        <g key={node.id} transform={`translate(${node.x},${node.y})`}>
          <rect
            width={W}
            height={H}
            rx={8}
            fill="var(--surface)"
            stroke={node.tone === 'gate' ? 'var(--ink)' : node.tone === 'audit' ? 'var(--verify)' : 'var(--input)'}
            strokeWidth={node.tone === 'gate' ? 1.5 : 1}
            strokeDasharray={node.tone === 'side' ? '4 4' : undefined}
          />
          <text x={10} y={30} fill="var(--ink)" fontSize={15} fontWeight={600} fontFamily="'Public Sans Variable', system-ui, sans-serif">
            {node.title}
          </text>
          <text x={10} y={52} fill="var(--ink-dim)" fontSize={12} fontFamily="'JetBrains Mono Variable', ui-monospace, monospace">
            {node.detail}
          </text>
        </g>
      ))}
      {/* The threshold line runs through the gate. */}
      <line
        x1={byId.gate.x + 10}
        x2={byId.gate.x + W - 10}
        y1={byId.gate.y + H - 10}
        y2={byId.gate.y + H - 10}
        stroke="var(--signal)"
        strokeWidth={2}
      />
    </svg>
  )
}

export function Architecture() {
  return (
    <Section id="architecture" labelledBy="architecture-title">
      <SectionHeading
        id="architecture-title"
        title="One Rust binary on the live path."
        lead="Ingest, the gate, extraction and the stream run in Rust. Training and evaluation run offline in Python, and their outputs are committed files the server loads."
      />
      <Reveal className="mt-12 hidden rounded-xl border border-border bg-canvas p-2 xl:block">
        <Diagram />
      </Reveal>
      <ol className="mt-10 flex flex-col gap-0 xl:sr-only">
        {STEPS.map(([title, text], i) => (
          <li key={title} className="relative border-l-2 border-input pb-6 pl-5 last:pb-0">
            <span
              aria-hidden="true"
              className={`absolute top-1 -left-[7px] size-3 rounded-full border-2 bg-canvas ${
                i === 3 ? 'border-ink' : i === 4 ? 'border-verify' : 'border-input'
              }`}
            />
            <p className="text-ink">
              <span className="font-semibold">{title}</span> <span className="text-ink-dim">{text}</span>
            </p>
          </li>
        ))}
      </ol>
    </Section>
  )
}
