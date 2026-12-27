# Deploying Siaga

The API runs on Render: one web service, `siaga-api`, from the GHCR image (`render.yaml`). Its
Postgres is a Neon project in Singapore, Render's region (the Blueprint does not create a database).
The landing and the console are one Vite single-page app hosted on Vercel (`vercel.json`).

## Pipeline

| Step | Where | What happens |
| --- | --- | --- |
| Push to `main` touching `backend/` or `data/` | `.github/workflows/image.yml` | Builds `backend/Dockerfile`, starts the image against Postgres 16, checks `/healthz`, pushes `ghcr.io/lidxgoesgiri/siaga-server:latest` and `:sha-<12>`, then calls the Render deploy hook with that exact digest |
| Push to `main` touching `frontend/`, `data/`, `eval/`, `loadtest/results/`, `contracts/schemas/` or `vercel.json` | Vercel | Rebuilds the site (`pnpm build`, which fails if fixture data would ship); other pushes are skipped by the `ignoreCommand` in `vercel.json` |
| After the image workflow succeeds on `main` | `.github/workflows/smoke.yml` | Waits until `/healthz` reports the new commit, then runs `scripts/smoke-live.mjs` (Playwright, fresh context) |
| On a 5-minute schedule, Dec 6 to Jan 9 (WIB); GitHub starts it far less often (see below) | `.github/workflows/uptime.yml` | Pings `/healthz` and the landing; each run is one sample of the uptime |

## One-time setup (repository owner)

The site needs the API's URL at build time and the API needs the site's origin for CORS. This
order settles both without a commit:

1. **GHCR package.** After the first image run on `main`, open the `siaga-server` package
   (GitHub profile, Packages), and under Package settings set visibility to Public, so Render can
   pull it without a credential. If it must stay private: create a GitHub token with
   `read:packages`, add it in Render as a registry credential, and add
   `creds: { fromRegistryCreds: { name: <credential name> } }` under `image:` in `render.yaml`.
2. **Vercel project.** Vercel dashboard, Add New, Project, import this repository. Settings:
   root directory = the repository root (the build reads `data/`, `eval/`, `loadtest/results/`
   and `contracts/schemas/` next to `frontend/`); framework preset Other (`vercel.json` sets the
   install and build commands and `frontend/dist` as output); Node.js 24.x (the version CI builds with). Production
   environment variables: `VITE_API_BASE` = `https://siaga-api.onrender.com` for now (corrected in
   step 4 if Render gives another URL). Set `VITE_SITE_URL` only if the site gets a domain of its
   own: link previews use the project's production URL without it. Deploy, and note that URL.
3. **Render Blueprint.** Render dashboard, New, Blueprint, pick this repository and branch
   `main`. Enter the values it asks for:
   - `SIAGA_ALLOWED_ORIGIN`: the Vercel production origin from step 2, without a trailing slash;
   - `DATABASE_URL`: the connection string of the Postgres database, with `sslmode=require`. On
     Neon take the direct address, without `-pooler` in the host name: the server listens for
     `NOTIFY`, which the pooled address does not pass on. An empty database is enough: the server
     runs its migrations when it starts;
   - `SIAGA_INGEST_TOKEN`: a long random value, for example `openssl rand -hex 32`;
   - `ADAPTION_API_KEY`, `GEMINI_API_KEY` and `GROQ_API_KEY`: keys from Adaption, Google AI Studio
     and the Groq console. The server asks Adaption first, then Gemini, Groq and OpenRouter, and
     skips a provider without a key; one that is out of credits or quota sits out while the next
     one answers. The models have defaults (`nemotron-SEA-LION-v4.8-120b-a12b`,
     `gemini-3.5-flash-lite`, `openai/gpt-oss-20b`); `SIAGA_ADAPTION_MODEL`, `SIAGA_GEMINI_MODEL` and `SIAGA_GROQ_MODEL`
     change them;
   - `OPENROUTER_API_KEY` and `SIAGA_LLM_MODEL`: the OpenRouter key and a current `:free` model
     that supports structured outputs. Every key may stay empty: the LLM is then off (`breaker`,
     reason `auth`) and the gate does not need it. Optional: `SIAGA_LLM_FALLBACK_MODELS`
     (comma-separated) and `SIAGA_LLM_PER_DAY`, this server's own cap across providers (50 by
     default; 1000 with a Gemini or Groq key or once OpenRouter's $10 credit is bought, and with an
     Adaption key as many as its credits cover).
4. **API URL in Vercel.** If the API's URL is not `https://siaga-api.onrender.com`, set
   `VITE_API_BASE` in the Vercel project to the real one and redeploy (Deployments, Redeploy).
   The site's CSP allows any `https://*.onrender.com` origin, so no commit is needed.
5. **Deploy hook.** Render, `siaga-api`, Settings, Deploy Hook: copy the URL into a GitHub
   Actions secret named `RENDER_DEPLOY_HOOK_URL` (Settings, Secrets and variables, Actions).
6. **Repository variables** (same page, Variables tab): `SIAGA_API_URL` (the Render API URL) and
   `SIAGA_WEB_URL` (the Vercel production URL). The smoke test and the uptime check read them.
7. **Check.** Run the `smoke` workflow by hand (Actions, smoke, Run workflow), and open the
   landing in a private window on a desktop and a phone; open `/console?event=<id>` directly too.

The free web service sleeps after 15 minutes without a request from outside and takes about a minute
to wake; the landing calls `/healthz` on load for that reason. Until January 10, 2027, 00:00 WIB the
server asks for its own public `/healthz` every 5 minutes, which keeps it awake
(`backend/crates/server/src/keep_awake.rs`; the address is Render's `RENDER_EXTERNAL_URL`). After
that date it sleeps again. A server that has stopped cannot wake itself: a visit or a deploy does.
GitHub starts scheduled workflows late and drops runs (on Dec 5, UTC, the 5-minute `uptime` schedule
ran twice in 17 hours), so that workflow only samples the uptime. Keep a single free web service in
the workspace so the monthly free hours cover the whole window.

Neon's [free plan](https://neon.com/docs/introduction/plans) has no end date, but two monthly
allowances: 100 CU-hours (400 hours at the smallest size, 0.25 CU) and 5 GB read from the database.
At either limit the database stops until the next month; nothing is billed. The server's workers
keep it awake for as long as the API is awake, which is why the pings have an end date: a whole month
(about 730 hours) would use the CU-hours up. Traffic measured on Dec 22, 2026: about 27 MB a day
while no run is live, and about 2 MB a minute for a replay at 300x with one viewer.

If the API answers 502 with `x-render-routing: no-deploy` and is up for only a few seconds every
few minutes, the instance is being restarted: Render, `siaga-api`, Events and Logs show why. That
happened after the deploy of Dec 5 (WIB); under the free instance's limits the server was then
reproduced running out of memory while embedding ("What broke on the hosted instance" in the
README).
`SIAGA_GATE_WORKERS=1` and `SIAGA_GATE_BATCH=16` (set in `render.yaml`) keep the gate well within
the 512 MB.

## Site settings (`vercel.json`)

| Setting | Value |
| --- | --- |
| Build | `cd frontend && npx --yes pnpm@10.28.0 install --frozen-lockfile`, then `... build`; output `frontend/dist` |
| Routes | Every path that is not a file goes to `/index.html`, so `/console?event=<id>` opens directly; `/assets/*`, `/data/*.json` and the other files in `dist` are served as they are |
| Headers | CSP (`script-src 'self'` plus the hash of the theme script in `frontend/index.html`, which a unit test compares, `connect-src 'self' https://*.onrender.com https://tiles.openfreemap.org`, fonts self-hosted, YouTube frames only from `youtube-nocookie.com`), `nosniff`, `Referrer-Policy`, `Permissions-Policy`, immutable caching for `/assets/*` |
| Skipped builds | `ignoreCommand`: no change under `frontend`, `data`, `eval`, `loadtest/results`, `contracts/schemas` or `vercel.json` since the previous commit |

## API settings

The image sets `PORT`, `SIAGA_COMMIT`, `SIAGA_DATA_DIR=/app/data` (model, calibration, events
and replays under it), `SIAGA_EMBED_CACHE=/opt/siaga/models`,
`SIAGA_GEONAMES_PATH=/app/data/geonames/cities15000.txt` and `HF_HUB_OFFLINE=1`. `render.yaml`
adds `SIAGA_ALLOWED_ORIGIN`, `SIAGA_TRUSTED_PROXIES=1` and `SIAGA_ENV=production` (refuses
fixture data). Every other setting, with its default, is in `backend/crates/server/README.md` and
`backend/.env.example`.

## Data retention

| Data | Kept |
| --- | --- |
| A run and everything in it (messages, receipts, extractions, incidents, actions, labels, events) | 24 hours after the run was created (`SIAGA_RUN_TTL_S`), then deleted with the run |
| LLM answers (`llm_answers`, keyed by the hash of the masked text) | 30 days, deleted by the housekeeping task |
| Daily LLM counts (`llm_daily`) | One row per day |
| `audit_log` | Not deleted: it is append-only by design (a trigger refuses updates and deletes) and holds no message text, only what people, the agents, the guardrail and the server did, 450 to 1,300 bytes each. A free Postgres of 0.5 GB holds several hundred thousand entries. `GET /v1/runs/{run_id}/audit` gives out the entries of a run. To archive, export rows older than the window you need with `COPY` and drop the trigger in a maintenance session |

## Local equivalents

| Command | What it does |
| --- | --- |
| `make image` | Builds the image as CI does (needs Docker) |
| `SIAGA_WEB_URL=... SIAGA_API_URL=... make smoke` | The live smoke test (`pnpm install` in `frontend/` first) |
| `make load` | Load tests against a running server (`loadtest/README.md`) |
| `make parity`, `make tau` | The evaluation regression checks CI runs |
