# syntax=docker/dockerfile:1.7
#
# Siaga API image. Build from the repository root:
#
#   docker build -f backend/Dockerfile --build-arg SIAGA_COMMIT=$(git rev-parse HEAD) -t siaga-server .
#
# Stages: chef (toolchain + cargo-chef), planner (dependency recipe), model (embedding model,
# checksum-verified), geonames (cities15000), builder (cached dependency layer, then the
# workspace, then an offline embedding check) and runtime.
# The build needs no database: sqlx reads the offline query data in backend/.sqlx (SQLX_OFFLINE).

ARG RUST_IMAGE=rust:1.97.0-slim-trixie
ARG RUNTIME_IMAGE=debian:trixie-slim

FROM ${RUST_IMAGE} AS chef
# g++ brings libstdc++, which the statically linked ONNX Runtime (ort) needs at link time.
RUN apt-get update \
 && apt-get install -y --no-install-recommends pkg-config libssl-dev ca-certificates curl g++ \
 && rm -rf /var/lib/apt/lists/*
RUN cargo install cargo-chef --version 0.1.78 --locked
WORKDIR /app/backend

FROM chef AS planner
COPY backend/ ./
RUN cargo chef prepare --recipe-path recipe.json

# all-MiniLM-L6-v2 (ONNX), the 384-dimension embedding model fastembed calls AllMiniLML6V2.
# Laid out as the Hugging Face hub cache fastembed reads (SIAGA_EMBED_CACHE), so the server
# loads it with no network access.
FROM ${RUNTIME_IMAGE} AS model
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && rm -rf /var/lib/apt/lists/*
ARG HF_REPO=Qdrant/all-MiniLM-L6-v2-onnx
ARG HF_REVISION=d13954661f83248295ba75c1ed411eef3b7b936e
WORKDIR /models
COPY <<'EOF' /tmp/model.sha256
bbd7b466f6d58e646fdc2bd5fd67b2f5e93c0b687011bd4548c420f7bd46f0c5  model.onnx
851ca67100d372ca3ae031a6abd168f53489eebfd7d89523f35c5c9b4d372c3c  tokenizer.json
1b4d8e2a3988377ed8b519a31d8d31025a25f1c5f8606998e8014111438efcd7  config.json
5d5b662e421ea9fac075174bb0688ee0d9431699900b90662acd44b2a350503a  special_tokens_map.json
abda01c8c14c5151ae498aceb30db406d6b91242c394fd88d3b6fd5a63a101e6  tokenizer_config.json
07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3  vocab.txt
EOF
RUN set -eu; \
    dir="models--$(echo "$HF_REPO" | sed 's|/|--|g')"; \
    snap="$dir/snapshots/$HF_REVISION"; \
    mkdir -p "$snap" "$dir/refs"; \
    printf '%s' "$HF_REVISION" > "$dir/refs/main"; \
    for f in model.onnx tokenizer.json config.json special_tokens_map.json tokenizer_config.json vocab.txt; do \
      curl -fsSL --retry 5 --retry-all-errors -o "$snap/$f" \
        "https://huggingface.co/$HF_REPO/resolve/$HF_REVISION/$f"; \
    done; \
    (cd "$snap" && sha256sum -c /tmp/model.sha256)

# GeoNames cities15000 for offline geocoding (CC BY 4.0). GeoNames rebuilds the file daily, so it
# has no fixed checksum; the build records its size and SHA-256 in the log.
FROM ${RUNTIME_IMAGE} AS geonames
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl unzip \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /geonames
RUN curl -fsSL --retry 5 --retry-all-errors -o cities15000.zip \
      https://download.geonames.org/export/dump/cities15000.zip \
 && unzip -q cities15000.zip cities15000.txt \
 && rm cities15000.zip \
 && test "$(wc -l < cities15000.txt)" -gt 20000 \
 && wc -l cities15000.txt && sha256sum cities15000.txt

FROM chef AS builder
ENV SQLX_OFFLINE=true \
    CARGO_TERM_COLOR=always
COPY --from=planner /app/backend/recipe.json recipe.json
COPY backend/rust-toolchain.toml ./
# Dependencies only: this layer is reused until Cargo.toml or Cargo.lock change. The ort crate
# downloads its ONNX Runtime binaries here.
RUN cargo chef cook --release --locked --recipe-path recipe.json
COPY backend/ ./
RUN cargo build --release --locked -p siaga-server -p siaga-cli \
 && mkdir -p /out \
 && cp target/release/siaga-server target/release/siaga-cli /out/
# The baked model must load with no network, exactly as the server will load it. Skipped while
# siaga-cli has no embed implementation (before the core crate is merged).
COPY --from=model /models /models
RUN --network=none if /out/siaga-cli embed --help | grep -q -- '--cache-dir'; then \
      echo 'water is rising near the bridge' > /tmp/probe.txt \
      && SIAGA_EMBED_CACHE=/models /out/siaga-cli embed --input /tmp/probe.txt --output /tmp/probe.ndjson \
      && test -s /tmp/probe.ndjson && echo "offline embedding ok"; \
    else echo "siaga-cli embed not implemented yet; offline model check skipped"; fi

FROM ${RUNTIME_IMAGE} AS runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates libssl3t64 libstdc++6 \
 && rm -rf /var/lib/apt/lists/* \
 && useradd --system --uid 10001 --home-dir /app --shell /usr/sbin/nologin siaga
WORKDIR /app
COPY --from=builder /out/siaga-server /out/siaga-cli /usr/local/bin/
# Every shared library the binaries need is in this image, and ONNX Runtime is linked in.
RUN ldd /usr/local/bin/siaga-server /usr/local/bin/siaga-cli \
 && ! ldd /usr/local/bin/siaga-server /usr/local/bin/siaga-cli | grep -E 'not found|onnxruntime'
COPY --from=model /models /opt/siaga/models
# Committed models, calibration, replay corpora and stats (S3 fills data/), plus GeoNames.
COPY data/ /app/data/
COPY --from=geonames /geonames/cities15000.txt /app/data/geonames/cities15000.txt

ARG SIAGA_COMMIT=""
# Render's free instance has 0.1 CPU and 512 MB; siaga-core runs ONNX Runtime on one thread.
ENV PORT=8080 \
    RUST_LOG=info \
    SIAGA_COMMIT=${SIAGA_COMMIT} \
    SIAGA_DATA_DIR=/app/data \
    SIAGA_EMBED_CACHE=/opt/siaga/models \
    SIAGA_GEONAMES_PATH=/app/data/geonames/cities15000.txt \
    HF_HUB_OFFLINE=1
USER siaga
EXPOSE 8080
STOPSIGNAL SIGTERM
CMD ["siaga-server"]
