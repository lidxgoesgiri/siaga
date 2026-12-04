// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  type BundleView,
  dataFileOfModule,
  documentKind,
  findFixtureFiles,
  findShippedFixtureModules,
  isFixtureDocument,
  isFixtureFile,
  isFixtureJson,
  isFixtureNdjson,
} from './fixture-guard.ts'

const FIXTURE_JSON = JSON.stringify({ fixture: true, event: 'example' }, null, 2)
const REAL_JSON = JSON.stringify({ fixture: false, event: 'example' }, null, 2)
const FIXTURE_NDJSON = '{"fixture": true, "event": "example"}\n{"id": 1}\n{"id": 2}\n'

describe('isFixtureJson', () => {
  it('is true for an object with a top-level "fixture": true', () => {
    expect(isFixtureJson(FIXTURE_JSON)).toBe(true)
    expect(isFixtureJson('{"event": "example", "fixture": true}')).toBe(true)
    expect(isFixtureJson('\uFEFF{"fixture": true}')).toBe(true)
  })

  it('is false for anything else', () => {
    const texts = [
      REAL_JSON,
      '{"fixture": "true"}',
      '{"fixture": 1}',
      '{"meta": {"fixture": true}}',
      '[{"fixture": true}]',
      'true',
      'null',
      '',
      '{"fixture": true',
    ]
    for (const text of texts) expect(isFixtureJson(text), text).toBe(false)
  })
})

describe('isFixtureNdjson', () => {
  it('decides on the first non-empty line', () => {
    expect(isFixtureNdjson(FIXTURE_NDJSON)).toBe(true)
    expect(isFixtureNdjson('\n  \r\n{"fixture": true}\r\n{"id": 1}\r\n')).toBe(true)
  })

  it('ignores later lines and empty text', () => {
    expect(isFixtureNdjson('{"id": 1}\n{"fixture": true}\n')).toBe(false)
    expect(isFixtureNdjson('')).toBe(false)
    expect(isFixtureNdjson('\n\n')).toBe(false)
  })
})

describe('isFixtureDocument', () => {
  it('picks the format from the file extension', () => {
    expect(isFixtureDocument('public/data/hero-sample.json', FIXTURE_JSON)).toBe(true)
    expect(isFixtureDocument('public/data/replay.ndjson', FIXTURE_NDJSON)).toBe(true)
    // Several JSON lines are not one JSON document.
    expect(isFixtureDocument('public/data/replay.json', FIXTURE_NDJSON)).toBe(false)
    expect(isFixtureDocument('public/notes.txt', FIXTURE_JSON)).toBe(false)
  })
})

describe('module ids', () => {
  it('map JSON and NDJSON modules to their files, with the query or hash stripped', () => {
    expect(dataFileOfModule('/repo/contracts/fixtures/hero.json')).toBe('/repo/contracts/fixtures/hero.json')
    expect(dataFileOfModule('/repo/contracts/fixtures/hero.json?raw')).toBe('/repo/contracts/fixtures/hero.json')
    expect(dataFileOfModule('/repo/contracts/fixtures/hero.json?import&raw')).toBe(
      '/repo/contracts/fixtures/hero.json',
    )
    expect(dataFileOfModule('/repo/contracts/fixtures/replay.ndjson?raw')).toBe(
      '/repo/contracts/fixtures/replay.ndjson',
    )
    expect(dataFileOfModule('/repo/contracts/fixtures/replay.ndjson?url')).toBe(
      '/repo/contracts/fixtures/replay.ndjson',
    )
    expect(dataFileOfModule('/repo/data/stats/flood.json#part')).toBe('/repo/data/stats/flood.json')
    expect(documentKind('/repo/contracts/fixtures/replay.ndjson')).toBe('ndjson')
    expect(documentKind('/repo/contracts/fixtures/hero.json')).toBe('json')
  })

  it('skip other modules and virtual modules', () => {
    const ids = [
      '/repo/frontend/src/main.tsx',
      '/repo/frontend/src/main.tsx?raw',
      '/repo/data/hero.json.ts',
      '/repo/data/schema.jsonc',
      '\0virtual:hero.json',
      '\0/repo/data/hero.json?commonjs-proxy',
    ]
    for (const id of ids) expect(dataFileOfModule(id), id).toBeNull()
  })
})

describe('with files on disk', () => {
  let dir: string

  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'fixture-guard-'))
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  async function write(relativePath: string, text: string): Promise<string> {
    const file = path.join(dir, relativePath)
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, text)
    return file
  }

  it('isFixtureFile reads JSON whole and NDJSON up to the first non-empty line', async () => {
    expect(await isFixtureFile(await write('hero.json', FIXTURE_JSON))).toBe(true)
    expect(await isFixtureFile(await write('stats.json', REAL_JSON))).toBe(false)
    expect(await isFixtureFile(await write('replay.ndjson', `\n\n${FIXTURE_NDJSON}`))).toBe(true)
    expect(await isFixtureFile(await write('real.ndjson', '{"id": 1}\n{"fixture": true}\n'))).toBe(false)
    expect(await isFixtureFile(await write('empty.ndjson', ''))).toBe(false)
    expect(await isFixtureFile(await write('notes.txt', FIXTURE_JSON))).toBe(false)
  })

  it('findFixtureFiles finds fixture documents in nested folders', async () => {
    const hero = await write('data/hero-sample.json', FIXTURE_JSON)
    const replay = await write('data/replay/flood.ndjson', FIXTURE_NDJSON)
    await write('data/stats.json', REAL_JSON)
    await write('data/replay/real.ndjson', '{"id": 1}\n')
    await write('assets/index.js', `console.log(${FIXTURE_JSON})`)
    await write('notes.txt', FIXTURE_JSON)

    expect(await findFixtureFiles(dir)).toEqual([hero, replay].sort())
  })

  it('findFixtureFiles returns nothing for a missing directory', async () => {
    expect(await findFixtureFiles(path.join(dir, 'missing'))).toEqual([])
  })

  it('findShippedFixtureModules counts modules the bundle kept, with or without a query', async () => {
    const hero = await write('fixtures/hero.json', FIXTURE_JSON)
    const replay = await write('fixtures/replay.ndjson', FIXTURE_NDJSON)
    const devOnly = await write('fixtures/dev-only.json', FIXTURE_JSON)
    const stats = await write('data/stats.json', REAL_JSON)

    const bundle: BundleView = {
      'assets/index-a1.js': {
        type: 'chunk',
        fileName: 'assets/index-a1.js',
        modules: {
          '/repo/frontend/src/main.tsx': { renderedLength: 120 },
          [hero]: { renderedLength: 300 },
          [`${replay}?raw`]: { renderedLength: 80 },
          // Tree-shaken, for example imported only inside `if (import.meta.env.DEV)`.
          [devOnly]: { renderedLength: 0 },
          [stats]: { renderedLength: 50 },
          '\0vite/modulepreload-polyfill.js': { renderedLength: 700 },
        },
      },
      'assets/ConsolePage-b2.js': {
        type: 'chunk',
        fileName: 'assets/ConsolePage-b2.js',
        modules: {
          [`${hero}?url`]: { renderedLength: 40 },
          // A plugin-generated module with no file on disk.
          [path.join(dir, 'fixtures/generated.json')]: { renderedLength: 10 },
        },
      },
      'assets/hero-c3.json': { type: 'asset', fileName: 'assets/hero-c3.json' },
    }

    expect(await findShippedFixtureModules(bundle)).toEqual([
      { file: hero, chunks: ['assets/ConsolePage-b2.js', 'assets/index-a1.js'] },
      { file: replay, chunks: ['assets/index-a1.js'] },
    ])
  })
})
