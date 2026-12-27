/* HTTP calls of the console. Errors carry the contract's ApiError body when the server sent one. */
import type {
  ActionApplied,
  ActionRequest,
  Alpha,
  ApiError,
  AssignmentUpdate,
  Card,
  Draft,
  DraftDecision,
  DraftList,
  EventList,
  IncidentList,
  IngestAccepted,
  LlmState,
  MessageDetail,
  ReportReceipt,
  Run,
  RunCreate,
  RunList,
  SetLlm,
  SummaryPage,
  TeamBoard,
  TryMessageAccepted,
} from '@/contract'
import { apiUrl } from '@/shared/api/config'

export class ApiRequestError extends Error {
  readonly status: number
  readonly body: ApiError | null
  /** Seconds from the Retry-After header or the body, when the server sent one. */
  readonly retryAfterS: number | null

  constructor(status: number, body: ApiError | null, retryAfterS: number | null) {
    super(body?.message ?? `Request failed with status ${status}`)
    this.name = 'ApiRequestError'
    this.status = status
    this.body = body
    this.retryAfterS = retryAfterS
  }
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  signal?: AbortSignal,
  read = (response: Response): Promise<unknown> => response.json(),
): Promise<T> {
  const headers = new Headers(init.headers)
  if (init.body !== undefined) headers.set('Content-Type', 'application/json')
  const response = await fetch(apiUrl(path), { ...init, headers, signal }).catch((error: unknown) => {
    // Each browser words a dead connection its own way, none of them for people ("Failed to fetch").
    if (!(error instanceof TypeError)) throw error
    throw new Error('The demo server did not answer. Check your connection and try again.')
  })
  if (!response.ok) {
    let body: ApiError | null = null
    try {
      body = (await response.json()) as ApiError
    } catch {
      body = null
    }
    const header = Number(response.headers.get('Retry-After'))
    const retryAfterS = Number.isFinite(header) && header > 0 ? header : (body?.retry_after_s ?? null)
    throw new ApiRequestError(response.status, body, retryAfterS)
  }
  // 204: accepted, and nothing to read.
  return (response.status === 204 ? undefined : await read(response)) as T
}

const post = <T>(path: string, body?: unknown) =>
  request<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) })
const put = <T>(path: string, body: unknown) =>
  request<T>(path, { method: 'PUT', body: JSON.stringify(body) })

export const api = {
  health: (signal?: AbortSignal) => request<{ status: 'ok' }>('/healthz', {}, signal),
  events: () => request<EventList>('/v1/events'),
  runs: () => request<RunList>('/v1/runs'),
  createRun: (body: RunCreate) => post<Run>('/v1/runs', body),
  run: (runId: string) => request<Run>(`/v1/runs/${runId}`),
  pause: (runId: string) => post<Run>(`/v1/runs/${runId}/pause`),
  resume: (runId: string) => post<Run>(`/v1/runs/${runId}/resume`),
  stop: (runId: string) => post<Run>(`/v1/runs/${runId}/stop`),
  /**
   * Says that this page no longer watches the run. keepalive lets the request outlive the page. Fire
   * and forget, since nothing is left to read the answer.
   */
  leave: (runId: string) => {
    void fetch(apiUrl(`/v1/runs/${runId}/leave`), { method: 'POST', keepalive: true }).catch(() => undefined)
  },
  setSpeed: (runId: string, speed: number) => put<Run>(`/v1/runs/${runId}/speed`, { speed }),
  setAlpha: (runId: string, alpha: Alpha) => put<Run>(`/v1/runs/${runId}/alpha`, { alpha }),
  setLlm: (runId: string, mode: SetLlm['mode']) => put<LlmState>(`/v1/runs/${runId}/llm`, { mode }),
  setGuardrail: (runId: string, auto: boolean) => put<Run>(`/v1/runs/${runId}/guardrail`, { auto }),
  recallAgents: (runId: string) => post<Run>(`/v1/runs/${runId}/agents/recall`),
  tryMessage: (runId: string, text: string) =>
    post<TryMessageAccepted>(`/v1/runs/${runId}/messages`, { text }),
  /** Adds a report to the run behind the key. Tells where the map puts it, and nothing else of the run. */
  sendReport: (reportKey: string, text: string) => post<ReportReceipt | undefined>(`/v1/reports/${reportKey}`, { text }),
  /** Says where the sender of that report is. */
  answerReport: (reportKey: string, report: string, text: string) =>
    post<ReportReceipt | undefined>(`/v1/reports/${reportKey}/${report}`, { text }),
  /** What the team behind the key has to do. */
  teamBoard: (teamKey: string, signal?: AbortSignal) => request<TeamBoard>(`/v1/teams/${teamKey}`, {}, signal),
  answerAssignment: (teamKey: string, assignmentId: string, update: AssignmentUpdate) =>
    post<void>(`/v1/teams/${teamKey}/assignments/${assignmentId}`, update),
  message: (messageId: string) => request<MessageDetail>(`/v1/messages/${messageId}`),
  /** keepalive: an action that still waited for its undo is sent while the page unloads. */
  applyAction: (messageId: string, action: ActionRequest, idempotencyKey: string) =>
    request<ActionApplied>(`/v1/messages/${messageId}/actions`, {
      method: 'POST',
      body: JSON.stringify(action),
      headers: { 'Idempotency-Key': idempotencyKey },
      keepalive: true,
    }),
  /** keepalive for the same reason. */
  decideDraft: (draftId: string, decision: DraftDecision) =>
    request<Draft>(`/v1/drafts/${draftId}/decision`, {
      method: 'POST',
      body: JSON.stringify(decision),
      keepalive: true,
    }),
  /** One page of matches below the line; `cursor` is the previous page's next_cursor. */
  searchSummary: (runId: string, q: string, cursor?: string) =>
    request<SummaryPage>(
      `/v1/runs/${runId}/summary?${new URLSearchParams({ q, limit: '20', ...(cursor ? { cursor } : {}) })}`,
    ),
  /** Every message below the line, all pages of the summary. */
  below: async (runId: string): Promise<Card[]> => {
    const items: Card[] = []
    let cursor: string | null = null
    do {
      const query = new URLSearchParams({ limit: '100', ...(cursor ? { cursor } : {}) })
      const page: SummaryPage = await request<SummaryPage>(`/v1/runs/${runId}/summary?${query}`)
      items.push(...page.items)
      cursor = page.next_cursor
    } while (cursor !== null)
    return items
  },
  importMessages: (runId: string, messages: string[]) =>
    post<IngestAccepted>(`/v1/runs/${runId}/import`, { messages }),
  incidents: (runId: string) => request<IncidentList>(`/v1/runs/${runId}/incidents`),
  drafts: (runId: string) => request<DraftList>(`/v1/runs/${runId}/drafts`),
  sealedLog: (runId: string) => request<string>(`/v1/runs/${runId}/audit`, {}, undefined, (response) => response.text()),
  streamUrl: (runId: string) => apiUrl(`/v1/runs/${runId}/stream`),
}
