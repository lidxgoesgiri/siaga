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

`dist/` is a static single-page app. Its host must rewrite unknown paths to `/index.html`, so that `/console` opens directly.

## Folders

| Path | What is in it | Used by |
| --- | --- | --- |
| `src/app/` | The shell: router, root layout, loading, error and not-found pages, global styles. | `src/main.tsx` |
| `src/shared/` | Design tokens (`styles/tokens.css`), motion tokens and `useMotionPreference()` (`motion/`), API config (`api/`), `cn()` (`lib/`). shadcn components go in `ui/`. | landing and console |
| `src/landing/` | The landing page at `/`, part of the main chunk. | router |
| `src/console/` | The operations console at `/console`, a chunk of its own. | router, only through `loadConsolePage()` |
| `src/contract/` | Contract types. `generated.ts` comes from `contracts/schemas/` (do not edit it by hand); `index.ts` adds the SSE event map and `parseRecording()` for recorded runs. Import from `@/contract`. | landing and console |
| `build/` | Build-time code: the fixture guard. | `vite.config.ts` |
| `scripts/` | `gen-contract.mjs`, the generator behind `pnpm gen:contract`. | `package.json` |
| `public/` | Files copied unchanged into `dist/`. | |

Never import the console statically. Load it with `loadConsolePage()` from `@/console`, so the console and MapLibre stay out of the landing page's JavaScript.

Anything that moves on its own runs only while `useMotionPreference().animate` is true. That covers `prefers-reduced-motion` and the global "Pause motion" toggle, which is saved in `localStorage`.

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
| `VITE_API_BASE` | the app, fixed at build time | Origin of the API, for example the Render web service URL. Empty or unset means same origin, which is what the dev proxy serves. |
| `SIAGA_DEV_API` | `pnpm dev` and `pnpm preview` | Backend that `/v1`, `/healthz` and `/readyz` are proxied to. Defaults to `http://localhost:8080`. |
| `SIAGA_ALLOW_FIXTURES` | `pnpm build`, from the shell only | `1` turns the fixture guard's error into a warning. Preview builds only. |
