import type {
  Calibration,
  Draft,
  EventCatalog,
  EventStats,
  HeroSample,
  LoadtestResult,
  LoeoResult,
  LoeoResults,
} from '@/contract'
import { repoPath, type Provenance, type Sourced } from './provenance'

/*
  Every number on the landing page comes from a committed result file. The files are found at
  build time with import.meta.glob, so a file that does not exist yet simply gives no data, and
  the section says the result is pending instead of showing a number.

  In development, and only there, a missing file falls back to its fixture in contracts/fixtures/.
  Those imports sit behind `import.meta.env.DEV`, which the production build replaces with false,
  so the fixture guard in build/fixture-guard.ts never sees them.
*/

type Loader<T> = () => Promise<T>

const loeoFiles = import.meta.glob<LoeoResults>('@eval/results/loeo.json', { import: 'default' })
const calibrationFiles = import.meta.glob<Calibration>('@data/calibration/*.json', { import: 'default' })
const statsFiles = import.meta.glob<EventStats>('@data/stats/*.json', { import: 'default' })
const loadtestFiles = import.meta.glob<LoadtestResult>('@loadtest/results/*.json', { import: 'default' })
const catalogFiles = import.meta.glob<EventCatalog>('@data/events.json', { import: 'default' })
const promotionFiles = import.meta.glob<Promotion>('@eval/results/siaga_llm.json', { import: 'default' })
const draftFiles = import.meta.glob<DraftSample>('@data/agent/draft-sample.json', { import: 'default' })

/** One draft of the incident agent, out of the recorded run (scripts/draft_sample.py). */
export interface DraftSample extends Provenance {
  event: string
  event_name: string
  alpha: number
  /** Counts over every draft of the run. */
  run: {
    messages: number
    finished: number
    by_model: number
    by_rules: number
    nothing: number
    sent_back: number
    /** Posts the model cited, and how many of them the dataset labels urgent. */
    cited: number
    cited_urgent: number
    /** The same two, for the posts the classifier had scored under 0.5, so it did not call them urgent. */
    cited_low: number
    cited_low_urgent: number
  }
  draft: Draft
  /** The steps of another draft, which the check sent back and which passed after a correction. */
  returned: Draft['steps'] | null
  /** The posts the draft read, in its own order. */
  reports: { id: string; text: string; t: number; s0: number }[]
}

type MissRate = Pick<LoeoResult, 'fnr' | 'fnr_ci_low' | 'fnr_ci_high'>

/** Misses of the gate alone and of the gate with the LLM, and the missed posts the LLM moved up. */
interface GateAndLlm {
  n_positive: number
  gate: MissRate
  gate_and_llm: MissRate
  promoted_positive: number
}

/** The LLM behind the gate, asked about the posts just under the line in a sample (eval/results/siaga_llm.json). */
export interface Promotion extends Provenance {
  provider: string
  model: string
  sample: { size: number }
  results: {
    alpha: number
    /** Posts just under the line, which the LLM read. */
    doubt_band: number
    promoted: number
    p0: GateAndLlm
    requests: GateAndLlm
    read_share: { gate: number; gate_and_llm: number }
  }[]
}

async function loadAll<T extends Provenance>(files: Record<string, Loader<T>>): Promise<Sourced<T>[]> {
  const keys = Object.keys(files).sort()
  const docs = await Promise.all(keys.map((key) => files[key]()))
  return docs.map((data, i) => ({ data, file: repoPath(keys[i]) }))
}

function fixture<T extends Provenance>(data: unknown, file: string): Sourced<T> {
  return { data: data as T, file }
}

export async function loadDraftSample(): Promise<Sourced<DraftSample> | null> {
  const [real] = await loadAll(draftFiles)
  return real ?? null
}

export async function loadPromotion(): Promise<Sourced<Promotion> | null> {
  const [real] = await loadAll(promotionFiles)
  return real ?? null
}

/** The LLM on one sample of posts: asked about each of them, and behind the gate. */
export async function loadLlmSample() {
  const promotion = await loadPromotion()
  if (!promotion) return null
  // Named fields, so the build leaves the file's 500 single answers out of the download.
  const { commit, generated_at, fixture, summary } = await import('@eval/results/llm_only.json')
  return { promotion, llmOnly: { data: { commit, generated_at, fixture, summary }, file: 'eval/results/llm_only.json' } }
}

/** What a dispatcher meets first: with requests for help on top, by the urgency score alone, and oldest first. */
export async function loadQueueOrder() {
  const { default: data } = await import('@eval/results/queue_order.json')
  return { data, file: 'eval/results/queue_order.json' }
}

/** Errors planted one at a time in the drafts of the recorded run, and how many the check sent back. */
export async function loadAgentCheck() {
  const { default: data } = await import('@eval/results/agent_check.json')
  return { data, file: 'eval/results/agent_check.json' }
}

export async function loadLoeo(): Promise<Sourced<LoeoResults> | null> {
  const [real] = await loadAll(loeoFiles)
  if (real) return real
  if (import.meta.env.DEV) {
    const mod = await import('@fixtures/data/loeo.json')
    return fixture<LoeoResults>(mod.default, 'contracts/fixtures/data/loeo.json')
  }
  return null
}

/** One calibration for each model. */
export async function loadCalibrations(): Promise<Sourced<Calibration>[]> {
  const all = await loadAll(calibrationFiles)
  if (all.length > 0) return all
  if (import.meta.env.DEV) {
    const mod = await import('@fixtures/data/calibration.json')
    return [fixture<Calibration>(mod.default, 'contracts/fixtures/data/calibration.json')]
  }
  return []
}

export async function loadStats(): Promise<Sourced<EventStats>[]> {
  const all = await loadAll(statsFiles)
  if (all.length > 0) return all
  if (import.meta.env.DEV) {
    const mod = await import('@fixtures/data/event-stats.json')
    return [fixture<EventStats>(mod.default, 'contracts/fixtures/data/event-stats.json')]
  }
  return []
}

export async function loadLoadtests(): Promise<Sourced<LoadtestResult>[]> {
  const all = await loadAll(loadtestFiles)
  if (all.length > 0) return all
  if (import.meta.env.DEV) {
    const mod = await import('@fixtures/data/loadtest.json')
    return [fixture<LoadtestResult>(mod.default, 'contracts/fixtures/data/loadtest.json')]
  }
  return []
}

export async function loadCatalog(): Promise<Sourced<EventCatalog> | null> {
  const [real] = await loadAll(catalogFiles)
  if (real) return real
  if (import.meta.env.DEV) {
    const mod = await import('@fixtures/data/events.json')
    return fixture<EventCatalog>(mod.default, 'contracts/fixtures/data/events.json')
  }
  return null
}

const HERO_SAMPLE_URL = '/data/hero-sample.json'

function isHeroSample(value: unknown): value is HeroSample {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray((value as HeroSample).messages) &&
    typeof (value as HeroSample).event === 'string'
  )
}

/**
 * The hero sample is fetched at run time from frontend/public/data/, so its 400 messages stay out
 * of the JavaScript. The dev server answers unknown paths with index.html, so anything that is not
 * a hero sample counts as missing.
 */
export async function loadHeroSample(signal?: AbortSignal): Promise<Sourced<HeroSample> | null> {
  try {
    const response = await fetch(HERO_SAMPLE_URL, { signal, headers: { Accept: 'application/json' } })
    if (response.ok) {
      const body: unknown = await response.json()
      if (isHeroSample(body)) return { data: body, file: 'frontend/public/data/hero-sample.json' }
    }
  } catch (error) {
    if (signal?.aborted) throw error
  }
  if (import.meta.env.DEV) {
    const mod = await import('@fixtures/data/hero-sample.json')
    return fixture<HeroSample>(mod.default, 'contracts/fixtures/data/hero-sample.json')
  }
  return null
}
