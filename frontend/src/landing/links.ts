/** Real destinations only. A link that does not exist yet stays null and is not rendered. */
export const REPO_URL = 'https://github.com/lidxgoesgiri/siaga'

export const LINKS = {
  repo: REPO_URL,
  readme: `${REPO_URL}#readme`,
  preregistration: `${REPO_URL}/blob/main/eval/PREREGISTRATION.md`,
  credits: `${REPO_URL}/blob/main/CREDITS.md`,
  humaid: 'https://crisisnlp.qcri.org/humaid_dataset',
  humaidLicense: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  /** The demo video on YouTube. Set when the video is published (see docs/build-log/s5.md). */
  video: null as string | null,
} as const

/** Commit page on GitHub, for source labels. */
export function commitUrl(commit: string): string {
  return `${REPO_URL}/commit/${commit}`
}

/** File at a commit on GitHub, for source labels. */
export function fileUrl(file: string, commit: string): string {
  return `${REPO_URL}/blob/${commit}/${file}`
}

/** The console, opened on the replay of an event when one is known. */
export function consoleHref(event?: string | null): string {
  return event ? `/console?event=${encodeURIComponent(event)}` : '/console'
}
