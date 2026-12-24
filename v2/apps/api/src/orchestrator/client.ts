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

export const orchestratorUnavailable = () =>
  new HttpError(503, 'orchestrator_unavailable', 'The run service is not reachable. Try again.')

const badAnswer = () => new HttpError(502, 'bad_gateway', 'The run service did not give a usable answer.')

export class OrchestratorClient {
  constructor(private readonly options: OrchestratorOptions) {}

  /** POST /runs. Returns the id of the run it created. */
  async startRun(userId: string, body: object): Promise<string> {
    const answer = (await this.post(userId, '/runs', body)) as { runId?: unknown } | null | undefined
    const runId = RunSchema.shape.id.safeParse(answer?.runId)
    if (!runId.success) throw badAnswer()
    return runId.data
  }

  /** POST /runs/:id/claim, cancel or approval. */
  async runAction(userId: string, runId: string, action: 'claim' | 'cancel' | 'approval', body: object): Promise<void> {
    await this.post(userId, `/runs/${encodeURIComponent(runId)}/${action}`, body)
  }

  private async post(userId: string, path: string, body: object): Promise<unknown> {
    const { url, token, timeoutMs = TIMEOUT_MS } = this.options
    let response: Response
    let text: string
    try {
      response = await fetch(`${url.replace(/\/+$/, '')}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', [INTERNAL_TOKEN_HEADER]: token, [USER_HEADER]: userId },
        body: JSON.stringify(body),
        // A redirect would take the token somewhere else.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
      text = await response.text()
    } catch {
      throw orchestratorUnavailable()
    }
    const json = parseJson(text)
    if (response.ok) return json
    // A 401 is about the gateway's token. Passed on, it would tell the client to sign the person out.
    const refusal = ApiErrorSchema.safeParse(json)
    if (response.status === 401 || response.status < 400 || !refusal.success) throw badAnswer()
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
