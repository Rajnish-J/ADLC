// The gateway's side of the orchestrator, which owns the run lifecycle. Every call carries the shared token and the
// signed-in user's id. Its refusals reach the caller unchanged, in the shared error envelope.
import { ApiErrorSchema, RunSchema } from '@adlc/contracts'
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

const badAnswer = (service: Service = 'run') =>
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

  /** POST /runs/:id/claim, cancel or approval. */
  async runAction(userId: string, runId: string, action: 'claim' | 'cancel' | 'approval', body: object): Promise<void> {
    await this.send('run', 'POST', userId, `/runs/${encodeURIComponent(runId)}/${action}`, body)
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

  private async send(
    service: Service,
    method: 'POST' | 'PATCH' | 'PUT',
    userId: string,
    path: string,
    body: object,
  ): Promise<unknown> {
    const { url, token, timeoutMs = TIMEOUT_MS } = this.options
    let response: Response
    let text: string
    try {
      response = await fetch(`${url.replace(/\/+$/, '')}${path}`, {
        method,
        headers: { 'content-type': 'application/json', [INTERNAL_TOKEN_HEADER]: token, [USER_HEADER]: userId },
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
