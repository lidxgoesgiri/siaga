/** Fields every committed data file carries (contracts/schemas/data/provenance.schema.json). */
export interface Provenance {
  commit: string
  generated_at: string
  fixture: boolean
}

/** A data document and the repository path it was read from. */
export interface Sourced<T extends Provenance> {
  data: T
  /** Path from the repository root, for example "eval/results/loeo.json". */
  file: string
}

const REPO_ROOTS = ['contracts/fixtures/', 'frontend/public/', 'loadtest/', 'eval/', 'data/']

/**
 * Turns an import.meta.glob key ("/../eval/results/loeo.json", "../data/stats/x.json") into a
 * path from the repository root. Keys outside the known roots are returned without leading
 * "./", "../" or "/".
 */
export function repoPath(globKey: string): string {
  const clean = globKey.replace(/\\/g, '/')
  for (const root of REPO_ROOTS) {
    const at = clean.indexOf(root)
    if (at !== -1 && (at === 0 || clean[at - 1] === '/')) return clean.slice(at)
  }
  return clean.replace(/^(?:\.{1,2}\/|\/)+/, '')
}

/** Short commit for labels: the first 7 characters. */
export function shortCommit(commit: string): string {
  return commit.slice(0, 7)
}

/** "eval/results/loeo.json, commit abc1234": the text a number's source label shows. */
export function sourceLabel(source: Sourced<Provenance>): string {
  return `${source.file}, commit ${shortCommit(source.data.commit)}`
}

/** The calibration whose model_id matches, or else the first one. */
export function pickCalibration<T extends Provenance & { model_id: string }>(
  all: Sourced<T>[],
  modelId?: string,
): Sourced<T> | null {
  if (all.length === 0) return null
  return all.find((entry) => entry.data.model_id === modelId) ?? all[0]
}

/** Hover text for a single number: file and commit. */
export function sourceTitle(source: Sourced<Provenance>): string {
  return `From ${source.file}, commit ${shortCommit(source.data.commit)}`
}
