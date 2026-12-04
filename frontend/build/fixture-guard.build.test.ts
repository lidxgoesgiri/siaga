// @vitest-environment node
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { build, createLogger } from 'vite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fixtureGuard } from './fixture-guard.ts'

// Runs real `vite build`s of a throwaway project, so the guard is checked against what the
// bundler actually keeps, including tree-shaking of development-only imports.

let root: string

async function write(relativePath: string, text: string): Promise<void> {
  const file = path.join(root, relativePath)
  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, text)
}

async function buildProject(allowFixtures = false): Promise<string[]> {
  const warnings: string[] = []
  const logger = createLogger('warn', { allowClearScreen: false })
  logger.warn = (message) => warnings.push(message)
  logger.error = () => {}
  await build({
    root,
    configFile: false,
    logLevel: 'warn',
    customLogger: logger,
    plugins: [fixtureGuard({ allowFixtures })],
    build: { outDir: 'dist', emptyOutDir: true },
  })
  return warnings
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'fixture-guard-build-'))
  // Vite derives import.meta.env.DEV from NODE_ENV, which the test runner sets to "test".
  vi.stubEnv('NODE_ENV', 'production')
  await write('index.html', '<!doctype html><title>t</title><script type="module" src="/main.js"></script>')
  await write('fixture.json', JSON.stringify({ fixture: true, event: 'example' }))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('fixtureGuard in a production build', () => {
  it('fails when a fixture is imported unconditionally', async () => {
    await write('main.js', "import data from './fixture.json'\ndocument.title = data.event\n")
    await expect(buildProject()).rejects.toThrow(/fixture\.json \(bundled into assets\/index-[\w-]+\.js\)/)
  })

  it('passes when the fixture is only imported inside if (import.meta.env.DEV)', async () => {
    await write(
      'main.js',
      "if (import.meta.env.DEV) {\n  import('./fixture.json').then((m) => console.log(m.default.event))\n}\ndocument.title = 'ok'\n",
    )
    await expect(buildProject()).resolves.toEqual([])
  })

  it('fails when a fixture file is copied from public/', async () => {
    await write('main.js', "document.title = 'ok'\n")
    await write('public/data/replay.ndjson', '{"fixture": true}\n{"id": 1}\n')
    await expect(buildProject()).rejects.toThrow(/dist\/data\/replay\.ndjson \(file in the build output\)/)
  })

  it('only warns when fixtures are allowed', async () => {
    await write('main.js', "import data from './fixture.json'\ndocument.title = data.event\n")
    const warnings = await buildProject(true)
    expect(warnings.join('\n')).toMatch(/SIAGA_ALLOW_FIXTURES=1 is set[\s\S]*fixture\.json \(bundled into/)
  })
})
