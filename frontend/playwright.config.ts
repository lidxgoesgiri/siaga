import { existsSync } from 'node:fs'
import { defineConfig, devices } from '@playwright/test'

/*
  End-to-end tests of the console against the e2e build (`pnpm build:e2e`), which includes the
  mock run from contracts/fixtures. Every test runs at 375, 768 and 1440 px, each with and
  without reduced motion. Tile and API hosts are stubbed in the tests, so no network is needed.
*/

// Where the browser lives when the installed Playwright's own download is missing.
const preinstalled = '/opt/pw-browsers/chromium'
const executablePath = process.env.PW_CHROMIUM_PATH ?? (existsSync(preinstalled) ? preinstalled : undefined)

const widths = [375, 768, 1440] as const
const port = 4173

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'off',
    launchOptions: {
      executablePath,
      // WebGL for MapLibre without a GPU.
      args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
    },
  },
  projects: widths.flatMap((width) =>
    (['no-preference', 'reduce'] as const).map((reducedMotion) => ({
      name: `${width}px${reducedMotion === 'reduce' ? '-reduced-motion' : ''}`,
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width, height: width < 768 ? 812 : 900 },
        hasTouch: false,
        isMobile: false,
        reducedMotion,
      },
    })),
  ),
  webServer: {
    command: `pnpm build:e2e && pnpm exec vite preview --outDir dist-e2e --port ${port} --strictPort`,
    url: `http://localhost:${port}/console`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
