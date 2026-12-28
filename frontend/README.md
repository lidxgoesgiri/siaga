# Siaga frontend

The landing page and the operations console of Siaga, built as one single-page app.

Stack: React 19, React Router 8, TypeScript 7, Vite 8, Tailwind CSS 4, Vitest 5 and oxlint. Needs Node 22.22.2 or newer and pnpm 10.

## Commands

Run them in `frontend/`.

| Command | What it does |
| --- | --- |
| `pnpm install` | Installs dependencies. |
| `pnpm dev` | Starts the dev server. `/v1`, `/healthz` and `/readyz` are proxied to the backend. |
| `pnpm build` | Type-checks, then builds to `dist/`. Fails if fixture data would ship. |
| `pnpm preview` | Serves `dist/` locally, with the same proxy. |
| `pnpm lint` | Lints with oxlint. |
| `pnpm typecheck` | Type-checks the app, the tests and the build code. |
| `pnpm test` | Runs the tests once. |
| `pnpm gen:contract` | Regenerates `src/contract/generated.ts` from `contracts/schemas/`. |
| `pnpm check:contract` | Fails when `src/contract/generated.ts` differs from what the schemas give. |
| `pnpm build:e2e` | Builds `dist-e2e/` with the mock run from the fixtures (`--mode e2e`). Never deploy it. |
| `pnpm e2e` | Builds `dist-e2e/`, serves it and runs the Playwright tests in `e2e/` at 375, 768 and 1440 px, each with and without reduced motion, with axe. They look at the dark theme; axe checks the colors of the light one too, and `theme.spec.ts` tests the switch. |

`dist/` is a static single-page app. Its host must rewrite unknown paths to `/index.html`, so that `/console`, `/report/<key>` and `/team/<key>` open directly.

## Folders

| Path | What is in it | Used by |
| --- | --- | --- |
| `src/app/` | The shell: router, root layout, loading, error and not-found pages, global styles. | `src/main.tsx` |
| `src/shared/` | Design tokens (`styles/tokens.css`), motion tokens and `useMotionPreference()` (`motion/`), the light and dark theme with `useTheme()` (`theme/`), API config (`api/`), `cn()` (`lib/`). shadcn components go in `ui/`. | landing and console |
| `src/landing/` | The landing page at `/`, part of the main chunk. | router |
| `src/console/` | The operations console at `/console`, a chunk of its own, and for phones, the small pages behind a run's links: `/report/<key>` (`report/`) and `/team/<key>` (`team/`). | router, only through `loadConsolePage()`, `loadReportPage()` and `loadTeamPage()` |
| `src/contract/` | Contract types. `generated.ts` comes from `contracts/schemas/` (do not edit it by hand); `index.ts` adds the SSE event map and `parseRecording()` for recorded runs. Import from `@/contract`. | landing and console |
| `build/` | Build-time code: the fixture guard and `html-meta.ts` (font preload, Open Graph tags). | `vite.config.ts` |
| `scripts/` | `gen-contract.mjs`, the generator behind `pnpm gen:contract`. | `package.json` |
| `public/` | Files copied unchanged into `dist/`. | |

## Console

`/console` gets its run from one of three sources behind the same interface (`src/console/data/source.ts`), all folded by one reducer (`src/console/data/store.ts`):

| Source | When | Labels |
| --- | --- | --- |
| Live: `GET /v1/runs/{id}/stream` through `EventSource` | Default. The console checks `/healthz` (every 5 s, up to 90 s while the server wakes), lists `/v1/events` and starts a run on "Start replay". `?event=<id>` preselects the event; `?event=own_messages` opens the form for a visitor's own list (`src/console/own/`, with the check of what was set aside). | the card's own origin |
| Recorded run: `public/data/recorded-run.ndjson`, and the log its server sealed, `recorded-run-log.txt` | "Watch a recorded run" while the server wakes, stays down or has no free slot, or `?source=recorded`. The guided tour (`src/console/tour/`) leads through it and takes its stops from the recording. Decisions stay in the browser; the dial and the LLM switch are off. | "recorded run" |
| Mock run: `contracts/fixtures/sse/mock-run.ndjson` | `?source=mock`, in `pnpm dev` and the e2e build only. It also answers the dial, actions and the LLM switch as the server would. `&rate=N` plays it N times faster. | "Mock run from fixtures" |

The basemap is OpenFreeMap's dark style, or its light one (`positron`) in the light theme (no API key, OpenStreetMap attribution). Its host, `tiles.openfreemap.org`, must be allowed in the deployed site's CSP (`connect-src`; MapLibre's worker is a same-origin file, so `worker-src 'self'`).

Never import the console statically. Load it with `loadConsolePage()` from `@/console`, so the console and MapLibre stay out of the landing page's JavaScript.

Anything that moves on its own runs only while `useMotionPreference().animate` is true, that is, while the system does not ask for reduced motion (`prefers-reduced-motion`).

Import aliases, set in both `vite.config.ts` and `tsconfig.app.json`:

| Alias | Folder |
| --- | --- |
| `@/` | `frontend/src/` |
| `@fixtures/` | `contracts/fixtures/` |
| `@data/` | `data/` |
| `@eval/` | `eval/` |
| `@loadtest/` | `loadtest/` |

## Fixtures

Development data lives in `contracts/fixtures/` and has a top-level `"fixture": true`. Committed results under `data/`, `eval/` and `loadtest/` have `"fixture": false`.

`pnpm build` fails, listing every offending file, when fixture data would ship:

- a `.json` or `.ndjson` module that ends up in the bundle, imported plainly or with a query such as `?raw` or `?url`;
- a `.json` or `.ndjson` file in `dist/`, for example one copied from `public/`. For NDJSON the first non-empty line decides.

Imports that the build removes do not count, so a fixture can be used in development only:

```ts
if (import.meta.env.DEV) {
  void import('@fixtures/example.json').then(({ default: sample }) => showSample(sample))
}
```

To build a preview that includes fixtures, run `SIAGA_ALLOW_FIXTURES=1 pnpm build`. The build then warns instead of failing. Never deploy that build.

The guard is `build/fixture-guard.ts`. `build/fixture-guard.test.ts` tests its parts and `build/fixture-guard.build.test.ts` runs real builds.

## Environment variables

Set them in the shell or in `.env.local` (start from `.env.example`). Only `.env.example` is committed.

| Variable | Read by | Meaning |
| --- | --- | --- |
| `VITE_API_BASE` | the app, fixed at build time | Origin of the API, the Render web service URL in production (a Vercel project setting). Empty or unset means same origin, which is what the dev proxy serves. |
| `VITE_OWN_SERVER` | the app, fixed at build time | `1` in the site of a desk's own server, which `infra/desk/Dockerfile` sets: the report page then speaks for a desk and not for a demo. |
| `VITE_SITE_URL` | `index.html` at build time | Deployed origin of the site, for absolute Open Graph and Twitter image URLs (`/og.png`). Empty takes the project's production address on Vercel (`VERCEL_PROJECT_PRODUCTION_URL`), and root-relative URLs, which most crawlers ignore, anywhere else. |
| `SIAGA_DEV_API` | `pnpm dev` and `pnpm preview` | Backend that `/v1`, `/healthz` and `/readyz` are proxied to. Defaults to `http://localhost:8080`. |
| `SIAGA_ALLOW_FIXTURES` | `pnpm build`, from the shell only | `1` turns the fixture guard's error into a warning. Preview builds only. |
