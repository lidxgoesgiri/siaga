function trimTrailingSlashes(base: string): string {
  return base.trim().replace(/\/+$/, '')
}

/**
 * Origin of the Siaga API, from VITE_API_BASE at build time, without a trailing slash.
 * Empty means same origin; in development Vite proxies /v1, /healthz and /readyz to the backend.
 */
export const API_BASE: string = trimTrailingSlashes(import.meta.env.VITE_API_BASE ?? '')

/** The site of a desk's own server, as infra/desk builds it. Any other is a demo, whose reports send nobody. */
export const OWN_SERVER: boolean = import.meta.env.VITE_OWN_SERVER === '1'

/** Joins a base URL and a path with exactly one slash between them. An empty base gives "/path". */
export function joinUrl(base: string, path: string): string {
  return `${trimTrailingSlashes(base)}/${path.replace(/^\/+/, '')}`
}

/** Absolute URL of an API path such as "/v1/stream" or "healthz". */
export function apiUrl(path: string): string {
  return joinUrl(API_BASE, path)
}
