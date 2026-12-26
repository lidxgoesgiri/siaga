# syntax=docker/dockerfile:1.7
# The site of a desk's own server and the sign-in in front of it. Built by compose.yml from the
# repository root; the API is the published image.
FROM node:24-bookworm-slim AS site
WORKDIR /app/frontend
COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN npx --yes pnpm@10.28.0 install --frozen-lockfile
COPY contracts/ /app/contracts/
COPY data/ /app/data/
COPY eval/ /app/eval/
COPY loadtest/results/ /app/loadtest/results/
COPY frontend/ ./
RUN VITE_OWN_SERVER=1 npx --yes pnpm@10.28.0 build

FROM caddy:2-alpine
COPY infra/desk/Caddyfile /etc/caddy/Caddyfile
COPY --from=site /app/frontend/dist /srv
