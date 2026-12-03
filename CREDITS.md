# Credits

Siaga was built during the Zyrelyx Global AI Hackathon, December 1–7, 2026. It uses the following third-party data, models, services, fonts and software.

## Data

| Data | Source | Licence | Used for |
|---|---|---|---|
| HumAID | F. Alam, U. Qazi, M. Imran and F. Ofli, "HumAID: Human-Annotated Disaster Incidents Data from Twitter with Deep Learning Benchmarks", ICWSM 2021 | CC BY-NC-SA 4.0 | Training, calibration, evaluation and replay |
| GeoNames `cities15000` | [geonames.org](https://www.geonames.org/) | CC BY 4.0 | Offline geocoding |

## Models and services

| Name | Licence or terms | Used for |
|---|---|---|
| `sentence-transformers/all-MiniLM-L6-v2` | Apache-2.0 | Message embeddings |
| [OpenRouter](https://openrouter.ai/) | OpenRouter terms of service | LLM extraction and promotion |

## Fonts

Barlow Condensed, Public Sans and JetBrains Mono, all under the SIL Open Font License 1.1, packaged by [Fontsource](https://fontsource.org/).

## Design

The format of [DESIGN.md](DESIGN.md) starts from the linear.app and aljazeera entries of [awesome-design-md](https://github.com/VoltAgent/awesome-design-md) (MIT).

## Software

Direct dependencies, with the licence their package metadata declares. Full lists with versions are in `backend/Cargo.lock`, `frontend/pnpm-lock.yaml` and `ml/uv.lock`.

| Part | Packages | Licence |
|---|---|---|
| Backend | axum, tokio, tower, tracing, tracing-subscriber, http-body-util | MIT |
| Backend | serde, serde_json, chrono, uuid, clap, thiserror, async-trait | MIT or Apache-2.0 |
| Frontend | React, React DOM, React Router, Vite, Vitest, Tailwind CSS, Motion, Lenis, clsx, tailwind-merge, jsdom, Testing Library, json-schema-to-typescript, tw-animate-css, oxlint | MIT |
| Frontend | MapLibre GL JS | BSD-3-Clause |
| Frontend | Lucide | ISC |
| Frontend | TypeScript, Playwright, class-variance-authority | Apache-2.0 |
| Frontend | axe-core for Playwright | MPL-2.0 |
| Frontend | GSAP and @gsap/react | GSAP Standard "no charge" license |
| Frontend | Animate UI (`@animate-ui/react`) | MIT with the Commons Clause |
| ML | jsonschema, referencing, pytest, ruff | MIT |
