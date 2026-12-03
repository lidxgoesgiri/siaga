import { createReadStream } from 'node:fs'
import type { Dirent } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { createInterface } from 'node:readline'
import type { Plugin, ResolvedConfig } from 'vite'

/*
  Production fixture guard.

  Development fixtures carry a top-level "fixture": true and must never ship. `vite build` fails
  when fixture data ends up in what the build produces:
  - a .json or .ndjson module that survives tree-shaking, imported plainly or with a query such
    as ?raw or ?url. This is checked in generateBundle against the modules each chunk kept.
  - a .json or .ndjson file in the output directory, which covers files copied from public/.
  An import that tree-shaking removes, such as one inside `if (import.meta.env.DEV)`, does not
  ship and does not count. With SIAGA_ALLOW_FIXTURES=1 the build warns instead of failing; use
  that for preview builds only.
*/

export const ALLOW_FIXTURES_ENV = 'SIAGA_ALLOW_FIXTURES'

export type DocumentKind = 'json' | 'ndjson'

/** The kind of data document a file path names, or null for any other file. */
export function documentKind(filePath: string): DocumentKind | null {
  if (filePath.endsWith('.ndjson')) return 'ndjson'
  if (filePath.endsWith('.json')) return 'json'
  return null
}

/**
 * The .json or .ndjson file behind a bundler module id, or null when the module is not one.
 * A query or hash (`?raw`, `?url`, `#x`) is stripped. Virtual modules (`\0` prefix) are skipped.
 */
export function dataFileOfModule(id: string): string | null {
  if (id.startsWith('\0')) return null
  const file = id.replace(/[?#].*$/s, '')
  return documentKind(file) === null ? null : file
}

function isFixtureValue(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    (value as { fixture?: unknown }).fixture === true
  )
}

/** True when JSON text is an object whose top-level "fixture" is true. Invalid JSON is not a fixture. */
export function isFixtureJson(text: string): boolean {
  try {
    return isFixtureValue(JSON.parse(text.replace(/^\uFEFF/, '')))
  } catch {
    return false
  }
}

/** True when the first non-empty line of NDJSON text is an object whose "fixture" is true. */
export function isFixtureNdjson(text: string): boolean {
  const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== '')
  return firstLine !== undefined && isFixtureJson(firstLine)
}

/** Decides from its text whether a .json or .ndjson file is a fixture document. Other files never are. */
export function isFixtureDocument(filePath: string, text: string): boolean {
  switch (documentKind(filePath)) {
    case 'json':
      return isFixtureJson(text)
    case 'ndjson':
      return isFixtureNdjson(text)
    default:
      return false
  }
}

async function readFirstNonEmptyLine(file: string): Promise<string> {
  const input = createReadStream(file, 'utf8')
  const lines = createInterface({ input, crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      if (line.trim() !== '') return line
    }
    return ''
  } finally {
    lines.close()
    input.destroy()
  }
}

/** Reads a data file and decides whether it is a fixture. Only the first non-empty NDJSON line is read. */
export async function isFixtureFile(file: string): Promise<boolean> {
  const kind = documentKind(file)
  if (kind === null) return false
  const text = kind === 'ndjson' ? await readFirstNonEmptyLine(file) : await readFile(file, 'utf8')
  return isFixtureDocument(file, text)
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT'
}

/** Every fixture document (.json or .ndjson) under dir, recursively, as sorted absolute paths. */
export async function findFixtureFiles(dir: string): Promise<string[]> {
  let entries: Dirent[]
  try {
    entries = await readdir(dir, { recursive: true, withFileTypes: true })
  } catch (error) {
    if (isMissingFile(error)) return []
    throw error
  }
  const fixtures: string[] = []
  for (const entry of entries) {
    if (!entry.isFile() || documentKind(entry.name) === null) continue
    const file = path.join(entry.parentPath, entry.name)
    if (await isFixtureFile(file)) fixtures.push(file)
  }
  return fixtures.sort()
}

/** The parts of an output bundle the guard reads. Rolldown's OutputBundle fits this shape. */
export type BundleView = Record<
  string,
  | { type: 'chunk'; fileName: string; modules: Record<string, { renderedLength: number }> }
  | { type: 'asset'; fileName: string }
>

export interface ShippedFixture {
  /** Absolute path of the fixture file. */
  file: string
  /** Output chunks that kept code from it. */
  chunks: string[]
}

/**
 * Fixture documents that ship as modules. A module ships when its chunk kept some of its code
 * (renderedLength > 0), so imports that tree-shaking removed do not count. Module ids with a
 * query count as well: the file is read from disk with the query stripped.
 */
export async function findShippedFixtureModules(bundle: BundleView): Promise<ShippedFixture[]> {
  const chunksByFile = new Map<string, Set<string>>()
  for (const output of Object.values(bundle)) {
    if (output.type !== 'chunk') continue
    for (const [id, module] of Object.entries(output.modules)) {
      const file = dataFileOfModule(id)
      if (file === null || module.renderedLength <= 0) continue
      const chunks = chunksByFile.get(file) ?? new Set<string>()
      chunks.add(output.fileName)
      chunksByFile.set(file, chunks)
    }
  }

  const shipped: ShippedFixture[] = []
  for (const [file, chunks] of chunksByFile) {
    let fixture: boolean
    try {
      fixture = await isFixtureFile(file)
    } catch (error) {
      // A module id that names no file on disk was generated by a plugin; there is nothing to read.
      if (isMissingFile(error)) continue
      throw error
    }
    if (fixture) shipped.push({ file, chunks: [...chunks].sort() })
  }
  return shipped.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0))
}

export interface FixtureGuardOptions {
  /** Warn instead of failing. Defaults to true when SIAGA_ALLOW_FIXTURES=1 is set. */
  allowFixtures?: boolean
}

interface Reporter {
  warn(message: string): void
  error(message: string): never
}

/** Vite plugin that fails `vite build` when fixture data would ship. Not active in dev or tests. */
export function fixtureGuard(options: FixtureGuardOptions = {}): Plugin {
  const allowFixtures = options.allowFixtures ?? process.env[ALLOW_FIXTURES_ENV] === '1'
  let config: ResolvedConfig
  let shippedModules: ShippedFixture[] = []

  function report(reporter: Reporter, outputFiles: string[]): void {
    const shown = (file: string) => path.relative(config.root, file).split(path.sep).join('/')
    const problems = [
      ...shippedModules.map(({ file, chunks }) => `${shown(file)} (bundled into ${chunks.join(', ')})`),
      ...outputFiles.map((file) => `${shown(file)} (file in the build output)`),
    ]
    if (problems.length === 0) return

    const list = problems.map((problem) => `  - ${problem}`).join('\n')
    if (allowFixtures) {
      reporter.warn(
        [
          `${ALLOW_FIXTURES_ENV}=1 is set, so this build contains fixture data.`,
          'DO NOT DEPLOY IT AS PRODUCTION. Fixture files in this build:',
          list,
        ].join('\n'),
      )
      return
    }
    reporter.error(
      [
        'Fixture data would ship in this production build.',
        'Files with a top-level "fixture": true are development data and must not be deployed:',
        list,
        `Remove the import or the file. For a preview build only, set ${ALLOW_FIXTURES_ENV}=1 to warn instead.`,
      ].join('\n'),
    )
  }

  return {
    name: 'siaga:fixture-guard',
    apply: 'build',

    configResolved(resolved) {
      config = resolved
    },

    buildStart() {
      shippedModules = []
    },

    async generateBundle(_outputOptions, bundle) {
      shippedModules = await findShippedFixtureModules(bundle)
      // Without write there is no output directory to scan, so decide on the modules alone.
      if (!config.build.write) report(this, [])
    },

    async writeBundle(outputOptions) {
      const outDir = path.resolve(config.root, outputOptions.dir ?? config.build.outDir)
      report(this, await findFixtureFiles(outDir))
    },
  }
}
