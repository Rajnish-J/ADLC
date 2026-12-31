// The gateway's side of the orchestrator, which owns the run lifecycle. Every call carries the shared token and the
// signed-in user's id. Its refusals reach the caller unchanged, in the shared error envelope.
import {
  ApiErrorSchema,
  EvidenceReceiptSchema,
  NextAssignmentSchema,
  RunSchema,
  type EvidenceReceipt,
  type NextAssignment,
} from '@adlc/contracts'
import { HttpError } from '../errors.js'

export const INTERNAL_TOKEN_HEADER = 'x-adlc-internal-token'
export const USER_HEADER = 'x-adlc-user-id'

const TIMEOUT_MS = 30_000

export interface OrchestratorOptions {
  url: string
  token: string
  timeoutMs?: number
}

/** The part of the orchestrator a call is for, as a failure names it. */
type Service = 'run' | 'catalog'

export type CatalogKind = 'agents' | 'skills' | 'workflows'

export const orchestratorUnavailable = (service: Service = 'run') =>
  new HttpError(503, 'orchestrator_unavailable', `The ${service} service is not reachable. Try again.`)

export const badAnswer = (service: Service = 'run') =>
  new HttpError(502, 'bad_gateway', `The ${service} service did not give a usable answer.`)

export class OrchestratorClient {
  constructor(private readonly options: OrchestratorOptions) {}

  /** POST /runs. Returns the id of the run it created. */
  async startRun(userId: string, body: object): Promise<string> {
    const answer = (await this.send('run', 'POST', userId, '/runs', body)) as { runId?: unknown } | null | undefined
    const runId = RunSchema.shape.id.safeParse(answer?.runId)
    if (!runId.success) throw badAnswer()
    return runId.data
  }

  /** POST /runs/:id/retry. Returns the id of the new run. */
  async retryRun(userId: string, runId: string, body: object): Promise<string> {
    const answer = await this.send('run', 'POST', userId, `/runs/${encodeURIComponent(runId)}/retry`, body)
    const newId = RunSchema.shape.id.safeParse((answer as { runId?: unknown } | null | undefined)?.runId)
    if (!newId.success) throw badAnswer()
    return newId.data
  }

  /** POST /runs/:id/claim, cancel or approval. */
  async runAction(userId: string, runId: string, action: 'claim' | 'cancel' | 'approval', body: object): Promise<void> {
    await this.send('run', 'POST', userId, `/runs/${encodeURIComponent(runId)}/${action}`, body)
  }

  /** PUT /harness-windows/:clientId: the window is there, with these harnesses. */
  async windowOpen(userId: string, clientId: string, body: object): Promise<void> {
    await this.send('run', 'PUT', userId, `/harness-windows/${encodeURIComponent(clientId)}`, body)
  }

  /** DELETE /harness-windows/:clientId. */
  async windowClosed(userId: string, clientId: string): Promise<void> {
    await this.send('run', 'DELETE', userId, `/harness-windows/${encodeURIComponent(clientId)}`, {})
  }

  /** POST /runs/:id/next. */
  async nextAssignment(userId: string, runId: string, body: object): Promise<NextAssignment> {
    const answer = await this.send('run', 'POST', userId, `/runs/${encodeURIComponent(runId)}/next`, body)
    const next = NextAssignmentSchema.safeParse(answer)
    if (!next.success) throw badAnswer()
    return next.data
  }

  /** POST /runs/:id/assignments/:assignmentId/submit. */
  async submitAssignment(userId: string, runId: string, assignmentId: string, body: object): Promise<void> {
    const path = `/runs/${encodeURIComponent(runId)}/assignments/${encodeURIComponent(assignmentId)}/submit`
    await this.send('run', 'POST', userId, path, body)
  }

  /** POST /runs/:id/environment-check: the run goes on when the check passed and it waited for that. */
  async environmentChecked(userId: string, runId: string, body: object): Promise<void> {
    await this.send('run', 'POST', userId, `/runs/${encodeURIComponent(runId)}/environment-check`, body)
  }

  /** POST /runs/:id/evidence. */
  async addEvidence(userId: string, runId: string, body: object): Promise<EvidenceReceipt> {
    const answer = await this.send('run', 'POST', userId, `/runs/${encodeURIComponent(runId)}/evidence`, body)
    const receipt = EvidenceReceiptSchema.safeParse(answer)
    if (!receipt.success) throw badAnswer()
    return receipt.data
  }

  /** PUT /runs/:id/changes. */
  async saveChanges(userId: string, runId: string, body: object): Promise<void> {
    await this.send('run', 'PUT', userId, `/runs/${encodeURIComponent(runId)}/changes`, body)
  }

  /** DELETE /runs/:id/evidence. Says whether it was still there to be deleted. */
  async deleteEvidence(userId: string, runId: string): Promise<boolean> {
    const answer = await this.send('run', 'DELETE', userId, `/runs/${encodeURIComponent(runId)}/evidence`, {})
    const deleted = (answer as { deleted?: unknown } | null | undefined)?.deleted
    if (typeof deleted !== 'boolean') throw badAnswer()
    return deleted
  }

  /** POST /runs/:id/test-runs. Returns the id of the session that looks for the cause, when there is one. */
  /** @param from `ci-test-runs` for a report that comes from CI and not from the window of the run. */
  async addTestRun(
    userId: string,
    runId: string,
    body: object,
    from: 'test-runs' | 'ci-test-runs' = 'test-runs',
  ): Promise<string | null> {
    const answer = await this.send('run', 'POST', userId, `/runs/${encodeURIComponent(runId)}/${from}`, body)
    const sessionId = RunSchema.shape.id.nullable().safeParse((answer as { sessionId?: unknown } | null)?.sessionId)
    if (!sessionId.success) throw badAnswer()
    return sessionId.data
  }

  /** POST /runs/:id/debug-sessions. Returns the id of the session. */
  async openDebugSession(userId: string, runId: string, body: object): Promise<string> {
    const answer = await this.send('run', 'POST', userId, `/runs/${encodeURIComponent(runId)}/debug-sessions`, body)
    const id = RunSchema.shape.id.safeParse((answer as { id?: unknown } | null)?.id)
    if (!id.success) throw badAnswer()
    return id.data
  }

  /** POST /debug-sessions/:id/diagnose, rating or close. */
  async debugAction(
    userId: string,
    sessionId: string,
    action: 'diagnose' | 'rating' | 'close',
    body: object,
  ): Promise<void> {
    await this.send('run', 'POST', userId, `/debug-sessions/${encodeURIComponent(sessionId)}/${action}`, body)
  }

  /** POST /catalog/:kind. Returns the id of the entry it created. */
  async createEntry(userId: string, kind: CatalogKind, body: object): Promise<string> {
    const answer = (await this.send('catalog', 'POST', userId, `/catalog/${kind}`, body)) as
      { id?: unknown } | null | undefined
    const id = RunSchema.shape.id.safeParse(answer?.id)
    if (!id.success) throw badAnswer('catalog')
    return id.data
  }

  /** PATCH /catalog/:kind/:id. */
  async updateEntry(userId: string, kind: CatalogKind, id: string, body: object): Promise<void> {
    await this.send('catalog', 'PATCH', userId, `/catalog/${kind}/${encodeURIComponent(id)}`, body)
  }

  /** PUT /catalog/agents/:id/enabled. */
  async setAgentEnabled(userId: string, agentId: string, body: object): Promise<void> {
    await this.send('catalog', 'PUT', userId, `/catalog/agents/${encodeURIComponent(agentId)}/enabled`, body)
  }

  /**
   * POST /catalog/import: what a repository defines. It gets no user, because a push to GitHub starts it too: whoever
   * calls this for a person checks their permission first.
   */
  importCatalog(body: object): Promise<unknown> {
    return this.send('catalog', 'POST', null, '/catalog/import', body)
  }

  private async send(
    service: Service,
    method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    userId: string | null,
    path: string,
    body: object,
  ): Promise<unknown> {
    const { url, token, timeoutMs = TIMEOUT_MS } = this.options
    let response: Response
    let text: string
    try {
      response = await fetch(`${url.replace(/\/+$/, '')}${path}`, {
        method,
        headers: {
          'content-type': 'application/json',
          [INTERNAL_TOKEN_HEADER]: token,
          ...(userId === null ? {} : { [USER_HEADER]: userId }),
        },
        body: JSON.stringify(body),
        // A redirect would take the token somewhere else.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
      text = await response.text()
    } catch {
      throw orchestratorUnavailable(service)
    }
    const json = parseJson(text)
    if (response.ok) return json
    // A 401 is about the gateway's token. Passed on, it would tell the client to sign the person out.
    const refusal = ApiErrorSchema.safeParse(json)
    if (response.status === 401 || response.status < 400 || !refusal.success) throw badAnswer(service)
    const { error, message, details } = refusal.data
    throw new HttpError(response.status, error, message, details)
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
