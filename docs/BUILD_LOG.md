# Build log

One entry per day. Each work session keeps its own notes in [`build-log/`](build-log/).

## December 3, 2026

- Repository bootstrapped in the lablint layout: `backend/` (Rust workspace), `frontend/` (React app), `ml/` (Python), `contracts/`.
- Contracts fixed before any implementation: JSON Schemas for every API body, stream event and data file, OpenAPI and AsyncAPI specs, synthetic fixtures generated from one seeded simulation, and a validator that also rejects fixtures in production data.
- Rust and TypeScript types for every schema, each tested against the fixtures; trait signatures for the gate, embedder, LLM extractor, geocoder and clusterer.
- CI for backend, frontend, ML and contracts. Details: [`build-log/s0.md`](build-log/s0.md).
