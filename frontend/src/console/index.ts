/**
 * Loads the console page. Import the page only through this function, never statically, so the
 * console and everything it imports (MapLibre included) stay in a chunk of their own.
 */
export function loadConsolePage() {
  return import('./ConsolePage')
}

/** Loads the page behind a run's report link, in a small chunk of its own. */
export function loadReportPage() {
  return import('./report/ReportPage')
}

/** Loads the page of a team, in a small chunk too. */
export function loadTeamPage() {
  return import('./team/TeamPage')
}
