# Lighthouse results

Lighthouse 12 reports of the landing page, run locally with the preinstalled Chromium
(`CHROME_PATH=/opt/pw-browsers/chromium`, `--headless=new --no-sandbox --disable-gpu`) against
`pnpm preview`. S6's Lighthouse CI writes its own reports here too.

| File | Profile | Performance | Accessibility | LCP | CLS | TBT |
| --- | --- | --- | --- | --- | --- | --- |
| `landing-mobile.json` | mobile (default) | 99 | 100 | 1.9 s | 0 | 24 ms |
| `landing-desktop.json` | `--preset=desktop` | 100 | 100 | 0.5 s | 0 | 0 ms |

Targets (UI spec): mobile ≥ 80, desktop ≥ 90, accessibility ≥ 95, LCP ≤ 2.5 s, CLS ≤ 0.1,
TBT ≤ 200 ms.

**How the page was built for these runs.** Dec 4, on the integrated branch (S7) with S3's real
result files and no fixtures: a production `pnpm build`, `pnpm preview` proxying `/healthz` to a
local `siaga-server` (so best practices is 100), Lighthouse 12.8.2 with the Chromium preinstalled
in the build container. The first runs (S5, with fixtures copied into the result paths) measured
mobile 98 and CLS 0.039; the heading and body fonts now render only when ready for the first
paint, which removed the shift.

`screenshots/` holds the landing at 375, 768 and 1440 px, each with and without
`prefers-reduced-motion: reduce`: the first screen (PNG) and the full page after scrolling
through it (JPEG), from the same preview build, with the real data (S7).
