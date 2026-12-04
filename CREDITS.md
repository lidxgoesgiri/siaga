# Credits

Siaga was built during the Zyrelyx Global AI Hackathon, December 1–7, 2026. It uses the following third-party data, models, services, fonts and software.

## Data

| Data | Source | Licence | Used for |
|---|---|---|---|
| HumAID | F. Alam, U. Qazi, M. Imran and F. Ofli, "HumAID: Human-Annotated Disaster Incidents Data from Twitter with Deep Learning Benchmarks", ICWSM 2021 | CC BY-NC-SA 4.0 | Training, calibration, evaluation and replay |
| GeoNames `cities15000` | [geonames.org](https://www.geonames.org/) | CC BY 4.0 | Offline geocoding (downloaded into the image; a 23-line excerpt is committed for tests in `backend/crates/geo/tests/data/`) |
| OpenStreetMap | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | ODbL 1.0 | Basemap data in the console |

## Models and services

| Name | Licence or terms | Used for |
|---|---|---|
| `sentence-transformers/all-MiniLM-L6-v2` | Apache-2.0 | Message embeddings |
| `Qdrant/all-MiniLM-L6-v2-onnx` (ONNX export of the model above, through fastembed) | Apache-2.0 | The embedding model baked into the server image |
| [OpenRouter](https://openrouter.ai/) | OpenRouter terms of service | LLM extraction and promotion |
| [OpenFreeMap](https://openfreemap.org/) | Free public instance, no key | Basemap style and tile hosting for the console map |
| [OpenMapTiles](https://openmaptiles.org/) | Schema CC BY 4.0, code BSD-3-Clause | Vector tile schema of the basemap |

## Fonts

Barlow Condensed, Public Sans and JetBrains Mono, all under the SIL Open Font License 1.1, packaged by [Fontsource](https://fontsource.org/).

## Design

The format of [DESIGN.md](DESIGN.md) starts from the linear.app and aljazeera entries of [awesome-design-md](https://github.com/VoltAgent/awesome-design-md) (MIT).

## UI components

| Component | Source | Licence | Where |
|---|---|---|---|
| GlyphBackground | [Animate UI](https://animate-ui.com/docs/components/backgrounds/glyph) | MIT with the Commons Clause (notice kept in the file) | `frontend/src/landing/vendor/animate-ui/glyph.tsx` |
| `infinite-moving-cards`, `sticky-scroll-reveal`, `timeline`, `container-scroll-animation` | [Aceternity UI](https://ui.aceternity.com/) ([licence](https://ui.aceternity.com/licence)) | Aceternity UI licence | `frontend/src/landing/vendor/aceternity/`, rewritten; links in each file |

The landing's peak chart, halftone wordmark and animated underline are rewrites from technique notes; no code was copied.

## Software

Direct dependencies, with the licence their package metadata declares. Full lists with versions are in `backend/Cargo.lock`, `frontend/pnpm-lock.yaml` and `ml/uv.lock`.

| Part | Packages | Licence |
|---|---|---|
| Backend | axum, tokio, tower, tracing, tracing-subscriber, http-body-util | MIT |
| Backend | serde, serde_json, chrono, uuid, clap, thiserror, async-trait | MIT or Apache-2.0 |
| Backend | sqlx, reqwest, regex, sha2, rand, ort (ONNX Runtime bindings) | MIT or Apache-2.0 |
| Backend | tower-http, metrics, metrics-exporter-prometheus, governor, statrs, async-stream | MIT |
| Backend | fastembed | Apache-2.0 |
| Backend | ONNX Runtime (linked into the server by ort) | MIT |
| Frontend | React, React DOM, React Router, Vite, Vitest, Tailwind CSS, Motion (motion), Lenis, clsx, tailwind-merge, jsdom, Testing Library, json-schema-to-typescript, tw-animate-css, oxlint | MIT |
| Frontend | MapLibre GL JS | BSD-3-Clause |
| Frontend | Lucide | ISC |
| Frontend | TypeScript, Playwright, class-variance-authority | Apache-2.0 |
| Frontend | axe-core for Playwright (`@axe-core/playwright`, tests only) | MPL-2.0 |
| Frontend | GSAP and @gsap/react | GSAP Standard "no charge" license |
| Frontend | Animate UI (`@animate-ui/react`) | MIT with the Commons Clause |
| ML | jsonschema, referencing, pytest, ruff | MIT |
