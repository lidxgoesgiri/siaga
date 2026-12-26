# Credits

Siaga was built during the build window of the Zyrelyx Global AI Hackathon, December 1 to 31, 2026. The code, prompts and evaluation in this repository were written in that window. It uses the third-party data, models, services, fonts, components and software below.

## Data

| Data | Source | Licence | Used for |
|---|---|---|---|
| HumAID | F. Alam, U. Qazi, M. Imran and F. Ofli, "HumAID: Human-Annotated Disaster Incidents Data from Twitter with Deep Learning Benchmarks", ICWSM 2021. [Dataset page](https://huggingface.co/datasets/QCRI/HumAID-events); per-event copy [`QCRI/HumAID-events`](https://huggingface.co/datasets/QCRI/HumAID-events) at revision `2e7ea23332006f075068b90d401b178d847b447a` | [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/) | Training, calibration, evaluation and the demo's replays. The tweet texts in `data/replay/`, `data/parity/` and `frontend/public/data/` are derived from it (phone numbers masked) and stay under CC BY-NC-SA 4.0, while the code is under the MIT License ([LICENSE](LICENSE)). Siaga is a non-commercial demo for this reason. |
| GeoNames `cities15000` | [geonames.org](https://www.geonames.org/) | [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) | Offline geocoding. Downloaded into the server image; a 23-line excerpt is committed for tests in `backend/crates/geo/tests/data/`. |
| OpenStreetMap | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/) | Basemap data in the console map |

## Models and services

| Name | Licence or terms | Used for |
|---|---|---|
| [`sentence-transformers/all-MiniLM-L6-v2`](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) | Apache-2.0 | Message embeddings (384 dimensions), in training and in the server |
| [`Qdrant/all-MiniLM-L6-v2-onnx`](https://huggingface.co/Qdrant/all-MiniLM-L6-v2-onnx), revision `d13954661f83248295ba75c1ed411eef3b7b936e` | Apache-2.0 | The ONNX export of the model above that fastembed loads; baked into the server image with checksums |
| [Adaption](https://adaptionlabs.ai/) | [Adaption terms of service](https://adaptionlabs.ai/terms-of-service) | LLM extraction and promotion on the hosted demo, and wherever `ADAPTION_API_KEY` is set, asked first; it hosts AI Singapore's open model [`nemotron-SEA-LION-v4.8-120b-a12b`](https://huggingface.co/aisingapore/Nemotron-SEA-LION-v4.8-120B-A12B) (MIT), or the one `SIAGA_ADAPTION_MODEL` names |
| [Gemini API](https://ai.google.dev/gemini-api) | [Gemini API Additional Terms of Service](https://ai.google.dev/gemini-api/terms) | LLM extraction and promotion when `GEMINI_API_KEY` is set, asked after Adaption; model `gemini-3.5-flash-lite` unless `SIAGA_GEMINI_MODEL` names another |
| [Groq](https://groq.com/) | [Groq terms of use](https://groq.com/terms-of-use) | LLM extraction and promotion when `GROQ_API_KEY` is set, asked after Gemini; model `openai/gpt-oss-20b` (Apache-2.0) unless `SIAGA_GROQ_MODEL` names another |
| [OpenRouter](https://openrouter.ai/) | [OpenRouter terms of service](https://openrouter.ai/terms) | LLM extraction and promotion when `OPENROUTER_API_KEY` and `SIAGA_LLM_MODEL` are set, asked last, through `:free` models. The hosted demo ran on it until Adaption took over in December: on December 5 its answers came from `nvidia/nemotron-3.5-super-vl:free` (each extraction names its model) |
| [OpenFreeMap](https://openfreemap.org/) | Free public instance, no key | Basemap style and tile hosting for the console map |
| [OpenMapTiles](https://openmaptiles.org/) | Schema CC BY 4.0, code BSD-3-Clause | Vector tile schema of the basemap |
| GitHub Actions, GitHub Container Registry, Render, Neon, Vercel | Their terms of service | CI, the server image, and hosting of the API (Render), its Postgres (Neon), and the landing and console (Vercel) |

The console map shows the basemap attribution "OpenFreeMap © OpenMapTiles Data from OpenStreetMap", with links to each, as the style requires.

## Fonts

Self-hosted through [Fontsource](https://fontsource.org/) npm packages; the pages make no request to a font service.

| Font | Designer | Licence | Package |
|---|---|---|---|
| [Barlow Condensed](https://github.com/jpt/barlow) | Jeremy Tribby | SIL Open Font License 1.1 | `@fontsource/barlow-condensed` |
| [Public Sans](https://public-sans.digital.gov/) | U.S. Web Design System | SIL Open Font License 1.1 | `@fontsource-variable/public-sans` |
| [JetBrains Mono](https://www.jetbrains.com/lp/mono/) | JetBrains | SIL Open Font License 1.1 | `@fontsource-variable/jetbrains-mono` |

## Design

[DESIGN.md](DESIGN.md) starts from the format of the linear.app and aljazeera entries of [awesome-design-md](https://github.com/VoltAgent/awesome-design-md) (MIT); the brand, fonts and colours are Siaga's own.

## UI components

| Component | Source | Licence | Where |
|---|---|---|---|
| GlyphBackground | [Animate UI](https://animate-ui.com/docs/backgrounds/glyph) by Elliot Sutton ([imskyleen/animate-ui](https://github.com/imskyleen/animate-ui)) | [MIT with the Commons Clause](https://github.com/imskyleen/animate-ui/blob/main/LICENSE.md); the copyright notice is kept in the file | `frontend/src/landing/vendor/animate-ui/glyph.tsx`, installed from the registry and changed (the file lists the changes) |
| Timeline, sticky scroll reveal, infinite moving cards, container scroll animation | [Aceternity UI](https://ui.aceternity.com/components) | [Aceternity UI licence](https://ui.aceternity.com/licence) | `frontend/src/landing/vendor/aceternity/`, rewritten without demo content; each file links to its component page |

Animate UI's notice, as kept in the file: "Copyright (c) Elliot Sutton (imskyleen). MIT License with the Commons Clause: https://github.com/imskyleen/animate-ui/blob/main/LICENSE.md. This notice must be kept."

## Technique credits

The team collected references for the landing page. Six of them were used for a technique, an idea or a layout pattern. Their code was not copied: each part was written for Siaga from a description of the technique, with Siaga's own data, and no demo numbers, names or images from the references.

| Reference | Author | What Siaga took | Where in Siaga |
|---|---|---|---|
| [Peak Chart](https://21st.dev/@louisstudios/components/peak-chart) (21st.dev) | Louis Studios | The technique: a line that draws up to its peak, a dot on the peak, a counting peak value, an event switcher | Section 2 chart of labelled tweets per hour, `frontend/src/landing/sections/PeakChart.tsx` |
| [Halftone wordmark footer](https://21st.dev/@kedhareswer/components/halftone-wordmark-footer) (21st.dev) | Kedhareswer Naidu | The technique: a word drawn as halftone dots that step aside from the pointer | Footer wordmark, `frontend/src/landing/sections/Footer.tsx` |
| [Particle drift](https://21st.dev/@mengto/components/particle-drift) background (21st.dev) | Meng To | The idea only: a thin line from the pointer to the nearest point, here a real message | Hero flow, `frontend/src/landing/hero/HeroFlow.tsx` |
| Author hero: [Portfolio Hero](https://21st.dev/@clevision/components/elias-author-hero) (21st.dev) | Clevision | The pattern only: motion's `LazyMotion` with `m` components to keep the bundle small | `frontend/src/landing/sections/Sections.tsx` |
| Language school, self-storage and architecture templates | 8B | Layout patterns only: a title revealed piece by piece, here word by word with the scroll; a pinned "how it works" chapter; a calm grid | `frontend/src/landing/components/SectionHeading.tsx`, the "How it works" section |

21st.dev component pages (links back, as the [21st.dev terms](https://21st.dev/terms) ask): the links in the table above. The team's own links to these pages were lost. On Dec 4, 2026 they were found again on 21st.dev: the Peak Chart under its author, the halftone footer and the particle drift by their titles, and the author hero by its page address (`elias-author-hero`) and the portrait and book carousel the team had noted.

The Peak Chart is offered under the [Louis Studios free licence](https://studios.lou15.com/license), for non-commercial use, which Siaga is.

The 8B templates each carry an MIT License file, read on Dec 4, 2026. Siaga took layout patterns from them and no code, so no 8B file or notice is in this repository.

The landing also uses [Lenis](https://github.com/darkroomengineering/lenis) (MIT) for smooth scrolling.

## Methods

- Clopper–Pearson intervals: C. J. Clopper and E. S. Pearson, "The use of confidence or fiducial limits illustrated in the case of the binomial", Biometrika 26 (1934).
- Threshold selection with a high-probability risk bound, in the style of [Learn then Test](https://arxiv.org/abs/2110.01052) (Angelopoulos, Bates, Candès, Jordan and Lei) and risk-controlling prediction sets ([Bates et al.](https://arxiv.org/abs/2101.02703)).
- Asking a person when the model is unsure, as in [KnowNo](https://arxiv.org/abs/2307.01928) (Ren et al.).

## Software

Container images: [PostgreSQL](https://www.postgresql.org/) (PostgreSQL Licence) for the database, and in a desk's own server [Caddy](https://caddyserver.com/) (Apache-2.0) as the web server with the sign-in.

<!-- deps:begin -->
_Generated by `python3 scripts/credits_deps.py` from the lockfiles and the licences the packages declare in their metadata. Development and test tools are included._

### Rust crates (428 packages, from `backend/Cargo.lock`)

| Licence | Packages |
|---|---|
| Apache-2.0 OR MIT | 282 |
| MIT | 68 |
| Unicode-3.0 | 18 |
| Apache-2.0 | 16 |
| Apache-2.0 OR MIT OR Zlib | 9 |
| Apache-2.0 OR Apache-2.0 WITH LLVM-exception OR MIT | 5 |
| (MIT OR Apache-2.0) AND Unicode-3.0 | 3 |
| CDLA-Permissive-2.0 | 3 |
| ISC | 3 |
| MIT OR Unlicense | 3 |
| Zlib | 3 |
| Apache-2.0 OR BSD-2-Clause OR MIT | 2 |
| Apache-2.0 OR BSL-1.0 OR MIT | 2 |
| Apache-2.0 OR ISC OR MIT | 2 |
| Apache-2.0 OR LGPL-2.1-or-later OR MIT | 2 |
| (Apache-2.0 OR MIT) AND BSD-3-Clause | 1 |
| 0BSD OR Apache-2.0 OR MIT | 1 |
| Apache-2.0 AND ISC | 1 |
| Apache-2.0 OR BSL-1.0 | 1 |
| BSD-3-Clause | 1 |
| MIT AND BSD-3-Clause | 1 |
| MPL-2.0 | 1 |

<details><summary>Every package, by licence</summary>

- **(Apache-2.0 OR MIT) AND BSD-3-Clause**: encoding_rs 0.8.44
- **(MIT OR Apache-2.0) AND Unicode-3.0**: unicode-ident 1.0.27, unicode-normalization 0.1.26, unicode-properties 0.1.5
- **0BSD OR Apache-2.0 OR MIT**: adler2 2.0.1
- **Apache-2.0**: approx 0.5.1, esaxx-rs 0.1.10, fastembed 7.8.0, hf-hub 0.5.0, lzma-rust2 0.15.8, nalgebra 0.33.3, nalgebra 0.35.0, nonzero_ext 0.3.0, openssl 0.10.82, safetensors 0.8.0, simba 0.10.2, simba 0.9.1, sketches-ddsketch 0.3.2, spm_precompiled 0.1.4, sync_wrapper 1.0.2, tokenizers 0.23.2
- **Apache-2.0 AND ISC**: ring 0.17.14
- **Apache-2.0 OR Apache-2.0 WITH LLVM-exception OR MIT**: linux-raw-sys 0.12.1, rustix 1.1.6, wasi 0.11.1+wasi-snapshot-preview1, wasip2 1.0.4+wasi-0.2.12, wit-bindgen 0.57.1
- **Apache-2.0 OR BSD-2-Clause OR MIT**: zerocopy 0.8.66, zerocopy-derive 0.8.66
- **Apache-2.0 OR BSL-1.0**: ryu 1.0.23
- **Apache-2.0 OR BSL-1.0 OR MIT**: wasite 0.1.0, whoami 1.6.1
- **Apache-2.0 OR ISC OR MIT**: hyper-rustls 0.27.10, rustls 0.23.48
- **Apache-2.0 OR LGPL-2.1-or-later OR MIT**: r-efi 5.3.0, r-efi 6.0.0
- **Apache-2.0 OR MIT**: ahash 0.8.15, allocator-api2 0.2.22, android_system_properties 0.1.7, anstream 1.0.1, anstyle 1.0.15, anstyle-parse 1.0.1, anstyle-query 1.1.6, anstyle-wincon 3.0.12, async-trait 0.1.92, atomic-waker 1.1.2, autocfg 1.5.1, base64 0.13.1, base64 0.22.1, base64 0.23.1, base64ct 1.8.3, bit-set 0.8.0, bit-vec 0.8.0, bitflags 2.13.2, block-buffer 0.10.4, bumpalo 3.20.4, cc 1.12.0, cfg-if 1.0.5, chacha20 0.10.2, chrono 0.4.45, clap 4.6.10, clap_builder 4.6.10, clap_derive 4.6.9, clap_lex 1.1.2, colorchoice 1.0.6, const-oid 0.9.6, cookie 0.18.3, cookie_store 0.22.1, core-foundation 0.10.1, core-foundation 0.9.4, core-foundation-sys 0.8.7, core_detect 1.0.0, cpufeatures 0.2.17, cpufeatures 0.3.1, crc 3.4.0, crc-catalog 2.5.0, crc32fast 1.5.6, crossbeam-deque 0.8.8, crossbeam-epoch 0.9.21, crossbeam-queue 0.3.14, crossbeam-utils 0.8.23, crypto-common 0.1.7, daachorse 3.0.3, dary_heap 0.3.9, der 0.7.10, der 0.8.3, deranged 0.5.9, derive_builder 0.20.2, derive_builder_core 0.20.2, derive_builder_macro 0.20.2, digest 0.10.7, dirs 6.0.0, dirs-sys 0.5.0, displaydoc 0.2.7, document-features 0.2.12, either 1.19.0, encode_unicode 1.0.0, equivalent 1.0.3, errno 0.3.15, etcetera 0.8.0, event-listener 5.4.2, fastrand 2.5.0, find-msvc-tools 0.1.16, flate2 1.1.11, flume 0.11.1, fnv 1.0.7, foreign-types 0.3.2, foreign-types-shared 0.1.1, form_urlencoded 1.2.3, futures-channel 0.3.34, futures-core 0.3.34, futures-executor 0.3.34, futures-intrusive 0.5.0, futures-io 0.3.34, futures-macro 0.3.34, futures-sink 0.3.34, futures-task 0.3.34, futures-timer 3.0.4, futures-util 0.3.34, getrandom 0.2.17, getrandom 0.3.4, getrandom 0.4.3, glam 0.30.10, glam 0.31.1, glam 0.32.1, glam 0.33.12, hashbrown 0.14.5, hashbrown 0.15.5, hashbrown 0.16.1, hashbrown 0.17.2, hashlink 0.10.0, heck 0.5.0, hex 0.4.3, hkdf 0.12.4, hmac 0.12.1, home 0.5.12, http 1.6.0, httparse 1.10.1, httpdate 1.0.3, hyper-tls 0.6.0, iana-time-zone 0.1.65, iana-time-zone-haiku 0.1.2, ident_case 1.0.1, idna 1.1.0, idna_adapter 1.2.2, indexmap 2.14.2, ipnet 2.12.3, is_terminal_polyfill 1.70.2, itertools 0.14.0, itoa 1.0.19, js-sys 0.3.107, lazy_static 1.5.1, libc 0.2.191, litrs 1.1.0, lock_api 0.4.14, log 0.4.35, matrixmultiply 0.3.11, md-5 0.10.6, mime 0.3.18, minimal-lexical 0.2.1, monostate 0.1.18, monostate-impl 0.1.18, multiversion_no_op 1.0.0, native-tls 0.2.18, ndarray 0.17.2, num-bigint 0.4.8, num-bigint-dig 0.8.6, num-complex 0.4.6, num-conv 0.2.2, num-integer 0.1.47, num-iter 0.1.46, num-rational 0.4.2, num-traits 0.2.19, once_cell 1.21.4, once_cell_polyfill 1.70.2, openssl-macros 0.1.1, openssl-probe 0.2.2, ort 2.0.0-rc.15, ort-sys 2.0.0-rc.15, parking 2.2.1, parking_lot 0.12.5, parking_lot_core 0.9.12, paste 1.0.15, pastey 0.2.3, pem-rfc7468 0.7.0, pem-rfc7468 1.0.0, percent-encoding 2.3.2, pin-project-lite 0.2.19, pkcs1 0.7.5, pkcs8 0.10.2, pkg-config 0.3.34, plain 0.2.3, portable-atomic 1.15.0, portable-atomic-util 0.2.8, powerfmt 0.2.1, ppv-lite86 0.2.21, proc-macro2 1.0.107, quote 1.0.47, rand 0.10.4, rand 0.8.8, rand 0.9.5, rand_chacha 0.3.1, rand_chacha 0.9.0, rand_core 0.10.1, rand_core 0.6.4, rand_core 0.9.5, rand_distr 0.4.3, rand_xoshiro 0.7.0, rapidhash 4.5.1, rawpointer 0.2.1, rayon 1.12.0, rayon-cond 0.4.0, rayon-core 1.13.0, regex 1.13.2, regex-automata 0.4.19, regex-syntax 0.8.12, reqwest 0.12.28, rsa 0.9.10, rustls-pki-types 1.16.0, rustversion 1.0.23, scopeguard 1.2.0, security-framework 3.7.0, security-framework-sys 2.17.0, serde 1.0.229, serde_core 1.0.229, serde_derive 1.0.229, serde_json 1.0.154, serde_path_to_error 0.1.20, serde_urlencoded 0.7.1, sha1 0.10.7, sha2 0.10.9, shlex 2.0.1, signal-hook-registry 1.4.8, signature 2.2.0, simdutf8 0.1.5, smallvec 1.16.6, socket2 0.6.5, spinning_top 0.3.1, spki 0.7.3, sqlx 0.8.6, sqlx-core 0.8.6, sqlx-macros 0.8.6, sqlx-macros-core 0.8.6, sqlx-mysql 0.8.6, sqlx-postgres 0.8.6, sqlx-sqlite 0.8.6, stable_deref_trait 1.2.1, static_assertions 1.1.0, stringprep 0.1.5, syn 2.0.119, syn 3.0.10, system-configuration 0.7.0, system-configuration-sys 0.6.0, tempfile 3.27.0, thiserror 2.0.21, thiserror-impl 2.0.21, thread_local 1.1.10, time 0.3.55, time-core 0.1.9, time-macros 0.2.32, tokio-rustls 0.26.6, typenum 1.20.1, unicode-bidi 0.3.18, unicode-normalization-alignments 0.1.12, unicode-segmentation 1.13.3, unicode-width 0.2.3, unicode_categories 0.1.1, ureq 3.5.2, ureq-proto 0.7.1, url 2.5.9, utf8-zero 0.8.1, utf8_iter 1.1.0, utf8parse 0.2.2, utf_types 1.0.0, uuid 1.29.3, vcpkg 0.2.15, version_check 0.9.5, wasm-bindgen 0.2.130, wasm-bindgen-futures 0.4.80, wasm-bindgen-macro 0.2.130, wasm-bindgen-macro-support 0.2.130, wasm-bindgen-shared 0.2.130, wasm-streams 0.4.2, web-sys 0.3.107, web-time 1.1.0, winapi 0.3.9, winapi-i686-pc-windows-gnu 0.4.0, winapi-x86_64-pc-windows-gnu 0.4.0, windows-core 0.62.2, windows-implement 0.60.2, windows-interface 0.59.3, windows-link 0.101.0, windows-link 0.2.1, windows-registry 0.6.1, windows-result 0.4.1, windows-strings 0.5.1, windows-sys 0.101.0, windows-sys 0.48.0, windows-sys 0.52.0, windows-sys 0.61.2, windows-targets 0.48.5, windows-targets 0.52.6, windows_aarch64_gnullvm 0.48.5, windows_aarch64_gnullvm 0.52.6, windows_aarch64_msvc 0.48.5, windows_aarch64_msvc 0.52.6, windows_i686_gnu 0.48.5, windows_i686_gnu 0.52.6, windows_i686_gnullvm 0.52.6, windows_i686_msvc 0.48.5, windows_i686_msvc 0.52.6, windows_x86_64_gnu 0.48.5, windows_x86_64_gnu 0.52.6, windows_x86_64_gnullvm 0.48.5, windows_x86_64_gnullvm 0.52.6, windows_x86_64_msvc 0.48.5, windows_x86_64_msvc 0.52.6, zeroize 1.9.2
- **Apache-2.0 OR MIT OR Zlib**: bytemuck 1.25.2, macro_rules_attribute 0.2.3, macro_rules_attribute-proc_macro 0.2.3, miniz_oxide 0.9.1, safe_arch 0.7.4, safe_arch 1.2.0, tinyvec 1.13.3, wide 0.7.33, wide 1.7.1
- **BSD-3-Clause**: subtle 2.6.1
- **CDLA-Permissive-2.0**: webpki-root-certs 1.0.12, webpki-roots 0.26.11, webpki-roots 1.0.12
- **ISC**: hmac-sha256 1.1.15, rustls-webpki 0.103.17, untrusted 0.9.0
- **MIT**: async-stream 0.3.6, async-stream-impl 0.3.6, atoi 2.0.0, axum 0.8.9, axum-core 0.5.6, bytes 1.12.2, castaway 0.2.4, compact_str 0.9.1, console 0.16.6, darling 0.20.11, darling_core 0.20.11, darling_macro 0.20.11, dashmap 6.2.1, dotenvy 0.15.7, fancy-regex 0.17.0, generic-array 0.14.7, governor 0.10.4, h2 0.4.21, http-body 1.1.0, http-body-util 0.1.5, hyper 1.13.0, hyper-util 0.1.21, indicatif 0.18.6, libm 0.2.16, libredox 0.1.25, libsqlite3-sys 0.30.1, matchers 0.2.0, metrics 0.24.6, metrics-exporter-prometheus 0.17.2, metrics-util 0.20.4, mio 1.2.5, nom 7.1.3, nu-ansi-term 0.50.3, openssl-sys 0.9.118, quanta 0.12.6, raw-cpuid 11.6.0, redox_syscall 0.5.18, redox_syscall 0.9.5, redox_users 0.5.3, schannel 0.1.30, sharded-slab 0.1.7, simd-adler32 0.3.10, slab 0.4.12, spin 0.9.9, statrs 0.18.0, statrs 0.19.1, strsim 0.11.1, synstructure 0.14.0, tokio 1.54.1, tokio-macros 2.7.2, tokio-native-tls 0.3.1, tokio-stream 0.1.19, tokio-util 0.7.20, tower 0.5.3, tower-http 0.6.11, tower-layer 0.3.3, tower-service 0.3.3, tracing 0.1.44, tracing-attributes 0.1.31, tracing-core 0.1.36, tracing-log 0.2.0, tracing-serde 0.2.0, tracing-subscriber 0.3.23, try-lock 0.2.5, unit-prefix 0.5.2, valuable 0.1.1, want 0.3.2, zmij 1.0.23
- **MIT AND BSD-3-Clause**: matchit 0.8.4
- **MIT OR Unlicense**: aho-corasick 1.1.5, byteorder 1.5.1, memchr 2.8.3
- **MPL-2.0**: option-ext 0.2.0
- **Unicode-3.0**: icu_collections 2.4.0, icu_locale_core 2.4.0, icu_normalizer 2.4.0, icu_normalizer_data 2.4.0, icu_properties 2.4.0, icu_properties_data 2.4.0, icu_provider 2.4.0, litemap 0.8.3, potential_utf 0.1.6, tinystr 0.8.5, writeable 0.6.4, yoke 0.8.4, yoke-derive 0.8.4, zerofrom 0.1.8, zerofrom-derive 0.1.8, zerotrie 0.2.5, zerovec 0.11.9, zerovec-derive 0.11.7
- **Zlib**: foldhash 0.1.5, foldhash 0.2.0, zlib-rs 0.6.9

</details>

### npm packages (167 packages, from `frontend/pnpm-lock.yaml`)

| Licence | Packages |
|---|---|
| MIT | 122 |
| ISC | 11 |
| Apache-2.0 | 10 |
| BSD-3-Clause | 5 |
| MPL-2.0 | 5 |
| BSD-2-Clause | 4 |
| OFL-1.1 | 3 |
| Apache-2.0 OR MIT | 2 |
| BlueOak-1.0.0 | 2 |
| 0BSD | 1 |
| PSF-2.0 | 1 |
| Python-2.0 | 1 |

<details><summary>Every package, by licence</summary>

- **0BSD**: tslib 2.9.1
- **Apache-2.0**: @playwright/test 1.65.2, @typescript/typescript-linux-x64 7.0.2, aria-query 5.3.0, class-variance-authority 0.7.1, detect-libc 2.1.2, expect-type 1.4.0, playwright 1.65.2, playwright-core 1.65.2, typescript 7.0.2, xml-name-validator 5.0.0
- **Apache-2.0 OR MIT**: @maplibre/mlt 1.4.0, qr 0.7.2
- **BlueOak-1.0.0**: graceful-fs 4.2.12, lru-cache 11.5.4
- **BSD-2-Clause**: @mapbox/tiny-sdf 2.3.0, @mapbox/unitbezier 1.0.0, entities 9.0.0, webidl-conversions 8.0.1
- **BSD-3-Clause**: @mapbox/vector-tile 3.0.0, maplibre-gl 6.20.0, pbf 5.2.1, source-map-js 1.3.0, tough-cookie 6.1.0
- **ISC**: @mapbox/point-geometry 1.1.0, @maplibre/geojson-vt 7.0.1, @maplibre/maplibre-gl-style-spec 26.11.0, earcut 3.2.4, kdbush 4.1.0, lucide-react 1.87.0, picocolors 1.1.1, potpack 2.1.0, quickselect 3.0.0, saxes 6.0.0, tinyqueue 3.0.0
- **MIT**: @animate-ui/react 2.4.6, @apidevtools/json-schema-ref-parser 11.9.3, @babel/code-frame 7.29.17, @babel/helper-validator-identifier 7.29.17, @babel/runtime 7.29.17, @exodus/bytes 1.16.0, @jridgewell/gen-mapping 0.3.13, @jridgewell/remapping 2.3.5, @jridgewell/resolve-uri 3.1.3, @jridgewell/sourcemap-codec 1.6.0, @jridgewell/trace-mapping 0.3.31, @jsdevtools/ono 7.1.3, @mapbox/jsonlint-lines-primitives 2.0.3, @maplibre/vt-pbf 4.3.3, @oxc-project/types 0.160.0, @oxlint/binding-linux-x64-gnu 1.96.0, @oxlint/binding-linux-x64-musl 1.96.0, @remix-run/route-pattern 0.22.1, @rolldown/binding-linux-x64-gnu 1.3.4, @rolldown/binding-linux-x64-musl 1.3.4, @rolldown/pluginutils 1.1.1, @tailwindcss/node 4.3.5, @tailwindcss/oxide 4.3.5, @tailwindcss/oxide-linux-x64-gnu 4.3.5, @tailwindcss/oxide-linux-x64-musl 4.3.5, @tailwindcss/oxide-wasm32-wasi 4.3.5, @tailwindcss/vite 4.3.5, @testing-library/dom 10.4.2, @testing-library/react 16.3.3, @types/aria-query 5.0.4, @types/chai 5.2.3, @types/deep-eql 4.0.2, @types/estree 1.0.11, @types/geojson 7946.0.16, @types/json-schema 7.0.15, @types/lodash 4.17.28, @types/node 26.6.11, @types/react 19.3.3, @types/react-dom 19.3.0, @vitejs/plugin-react 6.3.1, @vitest/mocker 5.1.2, @vitest/spy 5.1.2, ansi-regex 5.0.1, ansi-styles 5.2.0, assertion-error 2.0.1, bcp-47 2.1.2, bcp-47-match 2.0.3, bidi-js 1.1.0, chai 6.3.0, clsx 2.1.1, cookie-es 3.1.1, csstype 3.2.4, data-urls 8.0.0, decimal.js 10.6.0, dequal 2.0.3, dom-accessibility-api 0.5.16, enhanced-resolve 5.27.1, es-module-lexer 2.3.2, estree-walker 3.0.3, fdir 6.5.0, framer-motion 14.14.0, gl-matrix 3.4.4, html-encoding-sniffer 7.0.0, is-alphabetical 2.0.1, is-alphanumerical 2.0.1, is-decimal 2.0.1, is-potential-custom-element-name 1.0.1, jiti 2.7.0, js-tokens 4.0.0, js-yaml 4.3.2, js-yaml 5.5.0, jsdom 31.0.1, json-schema-to-typescript 16.0.0, json-stringify-pretty-compact 4.0.0, lenis 1.3.30, lodash 4.18.1, lz-string 1.5.0, magic-string 1.4.5, minimist 1.2.8, motion 14.14.0, motion-dom 14.14.0, motion-utils 14.7.0, murmurhash-js 1.0.0, nanoid 3.3.20, obug 3.0.0, oxlint 1.96.0, parse5 8.1.1, parse5-parser-stream 8.1.1, picomatch 4.0.7, postcss 8.5.34, prettier 3.10.2, pretty-format 27.5.1, protocol-buffers-schema 3.6.1, punycode 2.3.1, react 19.3.1, react-dom 19.3.1, react-is 17.0.2, react-router 8.5.3, require-from-string 2.0.2, rolldown 1.3.4, scheduler 0.28.0, std-env 4.3.0, tailwind-merge 3.7.3, tailwindcss 4.3.5, tapable 2.3.4, tinybench 6.2.5, tinyexec 1.4.0, tinyglobby 0.2.17, tldts 7.6.4, tldts-core 7.6.4, tr46 7.0.0, tw-animate-css 1.4.0, undici 8.14.0, undici-types 8.9.0, vite 8.4.1, vitest 5.1.2, w3c-xmlserializer 6.0.0, whatwg-mimetype 5.0.0, whatwg-url 17.3.0, why-is-node-running 3.2.1, xmlchars 2.2.0, zustand 5.1.0
- **MPL-2.0**: @axe-core/playwright 4.14.1, axe-core 4.14.1, lightningcss 1.33.0, lightningcss-linux-x64-gnu 1.33.0, lightningcss-linux-x64-musl 1.33.0
- **OFL-1.1**: @fontsource-variable/jetbrains-mono 5.3.0, @fontsource-variable/public-sans 5.3.0, @fontsource/barlow-condensed 5.3.0
- **PSF-2.0**: argparse 3.0.4
- **Python-2.0**: argparse 2.0.1

</details>

### Python packages (59 packages, from `ml/uv.lock`)

| Licence | Packages |
|---|---|
| MIT | 25 |
| BSD-3-Clause | 12 |
| Apache-2.0 | 8 |
| not installed here (platform-specific) | 3 |
| BSD (variant not declared) | 2 |
| MPL-2.0 | 2 |
| Apache-2.0 OR BSD-2-Clause | 1 |
| BSD-2-Clause | 1 |
| BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 | 1 |
| ISC | 1 |
| MIT-CMU | 1 |
| MPL-2.0 AND MIT | 1 |
| PSF-2.0 | 1 |

<details><summary>Every package, by licence</summary>

- **Apache-2.0**: arrow 1.4.0, fastembed 0.9.1, flatbuffers 25.12.19, hf-xet 1.8.0, huggingface-hub 1.33.0, requests 2.34.2, tokenizers 0.23.3, tzdata 2026.6
- **Apache-2.0 OR BSD-2-Clause**: packaging 26.4
- **BSD (variant not declared)**: scipy 1.18.1, webcolors 25.10.0
- **BSD-2-Clause**: pygments 2.21.0
- **BSD-3-Clause**: click 8.5.1, cloudpickle 3.1.3, fsspec 2026.9.0, httpcore 1.0.9, httpx 0.29.0, idna 3.20, joblib 1.6.0, jsonpointer 3.12, protobuf 7.36.2, python-dateutil 4.0.0, scikit-learn 1.9.1, threadpoolctl 3.8.0
- **BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0**: numpy 2.5.5
- **ISC**: isoduration 20.11.0
- **MIT**: anyio 4.16.0, attrs 26.1.0, charset-normalizer 3.5.3, filelock 4.3.2, h11 0.16.0, iniconfig 2.3.1, jsonschema 4.26.0, jsonschema-specifications 2025.9.1, lark 1.3.1, loguru 0.7.3, mmh3 5.3.2, narwhals 2.30.0, onnxruntime 1.32.0, pluggy 1.7.0, pytest 9.2.0, pyyaml 6.0.4, referencing 0.37.0, rfc3339-validator 0.1.4, rfc3986-validator 0.1.1, rfc3987-syntax 1.1.0, rpds-py 2026.9.1, ruff 0.17.6, six 1.17.0, uri-template 1.3.0, urllib3 2.8.0
- **MIT-CMU**: pillow 13.0.0
- **MPL-2.0**: certifi 2026.11.20, fqdn 1.6.0
- **MPL-2.0 AND MIT**: tqdm 4.70.1
- **not installed here (platform-specific)**: colorama 0.4.6, py-rust-stemmers 0.1.8, win32-setctime 1.2.1
- **PSF-2.0**: typing-extensions 4.16.0

</details>
<!-- deps:end -->
