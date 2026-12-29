/** Real destinations only. A link that does not exist yet stays null and is not rendered. */
export const REPO_URL = 'https://github.com/lidxgoesgiri/siaga'

export const LINKS = {
  repo: REPO_URL,
  readme: `${REPO_URL}#readme`,
  preregistration: `${REPO_URL}/blob/main/eval/PREREGISTRATION.md`,
  credits: `${REPO_URL}/blob/main/CREDITS.md`,
  /** The recorded run as text: every step of every draft. */
  agentLog: `${REPO_URL}/blob/main/eval/results/AGENT_LOG.md`,
  /** How a desk sets up a server of its own. */
  desk: `${REPO_URL}/tree/main/infra/desk#readme`,
  humaid: 'https://huggingface.co/datasets/QCRI/HumAID-events',
  humaidLicense: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  /** The National Association of Counties on who works in emergency management (survey of June 2018). */
  countySurvey:
    'https://www.naco.org/sites/default/files/documents/Emergency%20Management%20in%20County%20Government_03.25.19.pdf',
  /** The demo video on YouTube, as README links it; null hides its links. */
  video: 'https://youtu.be/xljjyl8BjXE' as string | null,
} as const

/** The console. Without an event in the address it offers the featured replay first. */
export const CONSOLE_HREF = '/console'

/** The guided tour: a recorded run, which plays without the server. */
export const TOUR_HREF = `${CONSOLE_HREF}?source=recorded`

/** The console's form for a list of the visitor's own messages. */
export const OWN_MESSAGES_HREF = `${CONSOLE_HREF}?event=own_messages`
