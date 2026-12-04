# Submission checklist

Status on Dec 4, 2026. Deadline: final submission before Dec 7, 10:00 WIB (Devpost closes at 12:00 WIB); a draft on Dec 6 in the evening.

Run `scripts/submission-check.sh` at any time. It fails while any `OWNER-TODO(...)` placeholder is left in the repository, the video link is unset or the footer still says "Team Siaga", and it runs the contract check, the README tables check and a check that the Devpost text and video script use README numbers. With `SIAGA_API_URL` and `SIAGA_WEB_URL` set it also checks `/healthz` and the landing.

## The submission checklist, item by item

| Item | State | Shown by, or what to do |
|---|---|---|
| Repository public | **Owner** | The repository is private today. GitHub, Settings, General, Danger Zone, Change visibility to Public. Do it after the GHCR step below and before the Devpost draft. |
| README with the video link and live URL on the first lines | Done, two placeholders | `README.md` line 3: replace `OWNER-TODO(live-url)` with the landing URL and `OWNER-TODO(video-url)` with the YouTube URL. |
| `CREDITS.md`, the "built Dec 1–7, 2026" statement, `docs/BUILD_LOG.md` | Done, two placeholders | `CREDITS.md` (opening sentence and lists generated from the lockfiles); `docs/BUILD_LOG.md`. Fill `OWNER-TODO(21st-urls)` (the 21st.dev page URL and author of the halftone wordmark, animated underline, particle drift and author hero components) and `OWNER-TODO(8b-license)` (the copyright line from the MIT LICENSE in the 8B language-school, self-storage and architecture zips). |
| `eval/PREREGISTRATION.md` committed before the full run | Done | Committed in `42776ee`; every result file records it as `preregistration_commit`. Lockbox opened once at `4e0b2e7` (`eval/results/lockbox.json`). |
| `make eval` and `make load` work from a clean clone | Done | Run on a fresh clone of `main`; timings and requirements in `docs/build-log/s8.md`, commands in the README's "Reproduce". |
| "Real vs simulated" table in the README | Done | `README.md`, "What is real and what is simulated". |
| README numbers equal the result files | Done | `cd ml && uv run siaga-eval tables --check`; also `ml/tests/test_tables.py` in CI. |
| Live URL tested in a private window, desktop and phone | **Owner** | After deploying (steps below): open the landing in a private window on a laptop and on a phone, click "Open live console", start a replay, move the α dial, press "Simulate LLM down". |
| Uptime check active until Dec 13; enough LLM quota | **Owner** | `.github/workflows/uptime.yml` runs every 5 minutes from Dec 6 00:00 to Dec 14 00:00 WIB once `SIAGA_API_URL` and `SIAGA_WEB_URL` are set. Add an external monitor on `/healthz` every 5 minutes (for example UptimeRobot) as a backup. LLM quota: see the OpenRouter step. |
| Video 2–4 minutes, public or unlisted, checked in a private window | **Owner** | Record from `docs/submission/video-script.md`; upload to YouTube; set the link in three places (below). |
| All team members registered, all students | **Owner** | Add every member to the Devpost project; put their names in the landing footer (`frontend/src/landing/sections/Footer.tsx`, replace "Team Siaga"). |
| Devpost draft Dec 6 evening; final before Dec 7 10:00 WIB | **Owner** | Text in `docs/submission/devpost.md`, thumbnail `docs/submission/thumbnail.png` (1800×1200, 3:2). |

## Owner steps, in order

1. **Merge the open pull requests** into `main` (the orchestrator does this): CI green on `main`, including the `image` workflow that pushes `ghcr.io/lidxgoesgiri/siaga-server`.
2. **GHCR package public** (`.github/DEPLOY.md`, step 1): GitHub profile, Packages, `siaga-server`, Package settings, Change visibility, Public.
3. **Render Blueprint** (`.github/DEPLOY.md`, step 2): Render dashboard, New, Blueprint, this repository, branch `main`. Secrets: `DATABASE_URL` (append `?sslmode=require` to an external URL without `sslmode`), `SIAGA_INGEST_TOKEN` (`openssl rand -hex 32`), and `OPENROUTER_API_KEY` with `SIAGA_LLM_MODEL` if the key exists (both may stay empty).
4. **Service URLs** (`.github/DEPLOY.md`, step 3): if Render's URLs differ from `https://siaga-api.onrender.com` and `https://siaga-web.onrender.com`, change `VITE_API_BASE`, `VITE_SITE_URL`, `SIAGA_ALLOWED_ORIGIN` and the CSP `connect-src` in `render.yaml`.
5. **GitHub secret and variables** (`.github/DEPLOY.md`, steps 4 and 5): secret `RENDER_DEPLOY_HOOK_URL` (Render, `siaga-api`, Settings, Deploy Hook); variables `SIAGA_API_URL` and `SIAGA_WEB_URL`.
6. **Smoke test** (`.github/DEPLOY.md`, step 6): Actions, smoke, Run workflow; then the private-window check on a desktop and a phone.
7. **OpenRouter key** (when available): set `OPENROUTER_API_KEY` and `SIAGA_LLM_MODEL` in Render. To report B2 and Siaga with LLM promotion, on a machine that reaches openrouter.ai with `OPENROUTER_API_KEY` and `SIAGA_B2_MODEL` set: `cd ml && uv run siaga-eval b2 && uv run siaga-eval tables`, commit the result files and the regenerated README from a clean tree, and update the numbers in `docs/submission/devpost.md` and `video-script.md` if they changed (`scripts/submission-check.sh` flags them). Re-record the console's fallback run with the LLM on: `scripts/record_run.py`, same event (`ecuador_earthquake_2016`). Optional: buy the $10 credit and set `SIAGA_LLM_PER_DAY=1000`.
8. **Code licence**: no licence is chosen yet. Pick one (for example MIT or Apache-2.0), add a `LICENSE` file, and replace `OWNER-TODO(license)` at the end of `README.md`. The HumAID-derived data (`data/replay/`, `data/parity/`, `frontend/public/data/`) stays CC BY-NC-SA 4.0 either way; `CREDITS.md` already says so.
9. **Credits placeholders**: `OWNER-TODO(21st-urls)` and `OWNER-TODO(8b-license)` in `CREDITS.md` (see the table above).
10. **Team names**: the landing footer (`frontend/src/landing/sections/Footer.tsx`, "Team Siaga") and the Devpost project members.
11. **Video**: record from `docs/submission/video-script.md`, upload to YouTube (public or unlisted), check it in a private window, then set the link in `README.md` (line 3), `frontend/src/landing/links.ts` (`LINKS.video`: the plain YouTube URL; the hero and footer link to it) and the Devpost form.
12. **Live URL in the README**: replace `OWNER-TODO(live-url)` with the landing URL.
13. **Run the check**: `SIAGA_API_URL=... SIAGA_WEB_URL=... scripts/submission-check.sh` until it prints "Submission check: ready."
14. **Make the repository public** (GitHub, Settings, General, Change visibility).
15. **Devpost form**: paste the sections of `docs/submission/devpost.md`, upload `docs/submission/thumbnail.png`, add the video URL, the live URL and the repository URL, add every team member, save the draft (Dec 6 evening), submit before Dec 7 10:00 WIB.
16. **Tag**: after submitting, the orchestrator tags the submitted commit `v1.0-submission` on the owner's word. Do not push to `main` after the deadline: the deployment must stay the submitted commit until judging ends (Dec 13).
