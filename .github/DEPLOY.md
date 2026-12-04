# Deploying Siaga

Two Render services from `render.yaml`: `siaga-api` (web service running the GHCR image) and
`siaga-web` (static site with the landing and the console). Postgres is the managed database
that already exists; the Blueprint does not create one.

## Pipeline

| Step | Where | What happens |
| --- | --- | --- |
| Push to `main` touching `backend/` or `data/` | `.github/workflows/image.yml` | Builds `backend/Dockerfile`, starts the image against Postgres 16, checks `/healthz`, pushes `ghcr.io/lidxgoesgiri/siaga-server:latest` and `:sha-<12>`, then calls the Render deploy hook with that exact digest |
| Push to `main` touching `frontend/`, `data/`, `eval/` or `loadtest/results/` | Render | Rebuilds the static site (`pnpm build`, which fails if fixture data would ship) |
| After the image workflow succeeds on `main` | `.github/workflows/smoke.yml` | Waits until `/healthz` reports the new commit, then runs `scripts/smoke-live.mjs` (Playwright, fresh context) |
| Every 5 minutes, Dec 6 to 13 (WIB) | `.github/workflows/uptime.yml` | Pings `/healthz` and the landing; the run list is the uptime history |

## One-time setup (repository owner)

1. **GHCR package.** After the first image run on `main`, open the `siaga-server` package
   (GitHub profile, Packages), and under Package settings set visibility to Public, so Render can
   pull it without a credential. If it must stay private: create a GitHub token with
   `read:packages`, add it in Render as a registry credential, and add
   `creds: { fromRegistryCreds: { name: <credential name> } }` under `image:` in `render.yaml`.
2. **Render Blueprint.** Render dashboard, New, Blueprint, pick this repository and branch
   `main`. Enter the secrets it asks for:
   - `DATABASE_URL`: the managed Postgres connection string (internal URL when the database is
     in the same region as the service). Render's external URL needs TLS: append
     `?sslmode=require` if it has no `sslmode`;
   - `SIAGA_INGEST_TOKEN`: a long random value, for example `openssl rand -hex 32`;
   - `OPENROUTER_API_KEY` and `SIAGA_LLM_MODEL`: the OpenRouter key and a current `:free` model
     that supports structured outputs. Both may stay empty: the LLM is then off (`breaker`,
     reason `auth`) and the gate does not need it. Optional: `SIAGA_LLM_FALLBACK_MODELS`
     (comma-separated) and `SIAGA_LLM_PER_DAY=1000` once the $10 credit is bought.
3. **URLs.** If Render gives a service a URL other than `https://siaga-api.onrender.com` or
   `https://siaga-web.onrender.com`, change `VITE_API_BASE`, `VITE_SITE_URL`,
   `SIAGA_ALLOWED_ORIGIN` and the CSP `connect-src` in `render.yaml` to the real ones.
4. **Deploy hook.** Render, `siaga-api`, Settings, Deploy Hook: copy the URL into a GitHub
   Actions secret named `RENDER_DEPLOY_HOOK_URL` (Settings, Secrets and variables, Actions).
5. **Repository variables** (same page, Variables tab): `SIAGA_API_URL` and `SIAGA_WEB_URL`, the
   two service URLs. The smoke test and the uptime check read them.
6. **Check.** Run the `smoke` workflow by hand (Actions, smoke, Run workflow), and open the
   landing in a private window on a desktop and a phone.

The free web service sleeps after a period without traffic and takes about a minute to wake; the
landing calls `/healthz` on load for that reason. The uptime workflow keeps it awake during the
judging window, but GitHub can delay scheduled runs, so an external monitor pinging `/healthz`
every 5 minutes (for example UptimeRobot) is a good backup. Keep a single free web service in
the workspace so the monthly free hours cover the whole window.

## API settings

The image sets `PORT`, `SIAGA_COMMIT`, `SIAGA_DATA_DIR=/app/data` (model, calibration, events
and replays under it), `SIAGA_EMBED_CACHE=/opt/siaga/models`,
`SIAGA_GEONAMES_PATH=/app/data/geonames/cities15000.txt` and `HF_HUB_OFFLINE=1`. `render.yaml`
adds `SIAGA_ALLOWED_ORIGIN`, `SIAGA_TRUSTED_PROXIES=1` and, once the real model and calibration
are committed, `SIAGA_ENV=production` (refuses fixture data). Every other setting, with its default, is in `backend/crates/server/README.md` and
`backend/.env.example`.

## Local equivalents

| Command | What it does |
| --- | --- |
| `make image` | Builds the image as CI does (needs Docker) |
| `SIAGA_WEB_URL=... SIAGA_API_URL=... make smoke` | The live smoke test (`pnpm install` in `frontend/` first) |
| `make load` | Load tests against a running server (`loadtest/README.md`) |
| `make parity`, `make tau` | The evaluation regression checks CI runs |
