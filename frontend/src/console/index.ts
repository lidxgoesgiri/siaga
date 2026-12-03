/**
 * Loads the console page. Import the page only through this function, never statically, so the
 * console and everything it imports (MapLibre included) stay in a chunk of their own.
 */
export function loadConsolePage() {
  return import('./ConsolePage')
}
