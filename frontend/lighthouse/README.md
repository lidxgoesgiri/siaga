# Lighthouse results

Lighthouse 12 reports of the landing page, run locally with the preinstalled Chromium
(`CHROME_PATH=/opt/pw-browsers/chromium`, `--headless=new --no-sandbox --disable-gpu`) against
`pnpm preview`. S6's Lighthouse CI writes its own reports here too.

| File | Profile | Performance | Accessibility | LCP | CLS | TBT |
| --- | --- | --- | --- | --- | --- | --- |
| `landing-mobile.json` | mobile (default) | 98 | 100 | 2.0 s | 0.039 | 30 ms |
| `landing-desktop.json` | `--preset=desktop` | 100 | 100 | 0.5 s | 0.002 | 0 ms |

Targets (UI spec): mobile ≥ 80, desktop ≥ 90, accessibility ≥ 95, LCP ≤ 2.5 s, CLS ≤ 0.1,
TBT ≤ 200 ms.

**How the page was built for these runs.** The result files that the landing reads (`data/stats/`,
`data/calibration/`, `eval/results/loeo.json`, `loadtest/results/`, `frontend/public/data/hero-sample.json`)
did not exist yet on Dec 4, so the fixtures were copied into those paths for the run only,
built with `SIAGA_ALLOW_FIXTURES=1`, and removed afterwards. The page therefore had the same
shape and data volume it will have with S3's files. Re-run after the real files land.

Best practices is 96 because `/healthz` returned 502 with no backend behind `pnpm preview`.

`screenshots/` holds the landing at 375, 768 and 1440 px, each with and without
`prefers-reduced-motion: reduce`: the first screen (PNG) and the full page after scrolling
through it (JPEG), from the same preview build.
