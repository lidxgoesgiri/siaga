# Deploy: live checks

Dec 4–5, 2026 (WIB). After S8, the owner deployed the site on Vercel (https://siaga-three.vercel.app) and the API on Render (https://siaga-api-p38h.onrender.com) by `.github/DEPLOY.md`. This work starts from `main` at a67acb7.

## Done

- **Live smoke test.** The `smoke` workflow, run by hand: the API's `/healthz` is ok (version 0.1.0, commit 441a032), the landing loads without console errors and its own `/healthz` request succeeds (so `VITE_API_BASE`, CORS and the CSP agree), and `/console` opens directly. `/readyz` answers `ready` (database ok, model ok).
- **Live LLM check.** One replay of `ecuador_earthquake_2016` at 120× on the live API, its stream recorded for 150 s: 155 decisions and 127 extraction events. The LLM was on and spent the run's whole quota (20 calls), but no extraction came back `ok` (120 `breaker`, 7 `quota`), and the breaker opened four times with reason `errors`.
- **Cause.** The server's request, sent from the build container to `nvidia/nemotron-3.5-super-vl:free`, came back HTTP 200 with `finish_reason` `length`, 512 reasoning tokens and empty content. The free models with structured outputs reason by default, and `max_tokens` 512 leaves no room for the answer: Nemotron 3.5 Super VL and LFM 3 1.7B returned nothing, ERNIE 5.5 Flash Preview stopped in the middle of the JSON (Particle 1, the fourth, was rate-limited upstream when tried). With `"reasoning": {"enabled": false}`, Nemotron (1.4 s, 82 tokens) and ERNIE (1.5 s, 68 tokens) answered with valid JSON. Raising `max_tokens` to 2048 with reasoning on also worked for Nemotron, in 12.1 s and 1,171 tokens.
- **Fix** (`backend/crates/llm`). Requests carry `"reasoning": {"enabled": false}` unless `SIAGA_LLM_REASONING=model`, which keeps the model's default for a model without the `reasoning` parameter (with `provider.require_parameters` such a model would find no endpoint). `max_tokens` stays 512. Tests: the body in strict and JSON mode, the `model` setting, and the mock round trip. `cargo test -p siaga-llm` (14 + 23 pass), `cargo fmt --all --check`, and `cargo clippy -p siaga-llm -p siaga-server --all-targets -- -D warnings` are clean.

## Not done

- **The fix is not live yet.** It reaches Render after the merge: the image workflow builds the image and calls the deploy hook (`RENDER_DEPLOY_HOOK_URL`, set by the owner), then the smoke workflow waits for the new commit. The live LLM check is repeated after that.

## Decisions

- **No $10 OpenRouter credit** (owner, Dec 4). The account stays on the free tier: 50 free-model requests a day for the whole account, shared by the live demo and any evaluation. B2's 500 pre-registered messages cannot finish before the deadline at that rate, so B2 and Siaga with LLM promotion stay "not run"; their recorded reason ("no key") is corrected to the quota in the next docs change. `SIAGA_LLM_PER_DAY` stays 50.
- **Reasoning off by default** rather than a larger `max_tokens`: the answer is a short JSON object, and with reasoning on Nemotron took 12.1 s instead of 1.4 s.
