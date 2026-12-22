/**
 * The value of a design token, for canvas and WebGL: they cannot resolve `var(--…)`. The fallback
 * covers a page without the stylesheet, such as a test.
 */
export function readToken(name: string, fallback: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
}
