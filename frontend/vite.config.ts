import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { loadEnv, type ProxyOptions } from 'vite'
import { defineConfig } from 'vitest/config'
import { fixtureGuard } from './build/fixture-guard.ts'
import { htmlMeta } from './build/html-meta.ts'

const frontendRoot = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = path.resolve(frontendRoot, '..')

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  // The backend that /v1, /healthz and /readyz go to in dev and preview. Set SIAGA_DEV_API in
  // the shell or in .env.local; nothing else is read from .env files here.
  const devApi = loadEnv(mode, frontendRoot, 'SIAGA_DEV_API').SIAGA_DEV_API || 'http://localhost:8080'
  // Deployed origin for absolute Open Graph URLs, e.g. https://siaga.onrender.com.
  const siteUrl = loadEnv(mode, frontendRoot, 'VITE_SITE_URL').VITE_SITE_URL ?? ''

  // The proxy pipes each upstream response through as it arrives and sets no timeout, so SSE
  // streams pass unbuffered. Do not add proxyTimeout here: it would cut long-lived streams.
  const apiProxy = (): ProxyOptions => ({ target: devApi, changeOrigin: true })

  return {
    plugins: [react(), tailwindcss(), fixtureGuard(), htmlMeta(siteUrl)],
    resolve: {
      // Keep in sync with "paths" in tsconfig.app.json.
      alias: {
        '@': path.resolve(frontendRoot, 'src'),
        '@fixtures': path.resolve(repoRoot, 'contracts/fixtures'),
        '@data': path.resolve(repoRoot, 'data'),
        '@eval': path.resolve(repoRoot, 'eval'),
        '@loadtest': path.resolve(repoRoot, 'loadtest'),
      },
    },
    server: {
      // The aliases above point outside frontend/, so the dev server may read the whole repo.
      fs: { allow: [repoRoot] },
      proxy: {
        '/v1': apiProxy(),
        '/healthz': apiProxy(),
        '/readyz': apiProxy(),
      },
    },
    test: {
      environment: 'jsdom',
      // Each test file runs isolated in a fresh environment, since tests stub globals such as matchMedia.
      pool: 'forks',
      isolate: true,
      include: ['src/**/*.test.{ts,tsx}', 'build/**/*.test.ts'],
      setupFiles: ['./src/test-setup.ts'],
      // One query may wait 4 s there, so a test with two of them can outlast the default 5 s.
      testTimeout: 10_000,
      restoreMocks: true,
      unstubEnvs: true,
      unstubGlobals: true,
    },
  }
})
