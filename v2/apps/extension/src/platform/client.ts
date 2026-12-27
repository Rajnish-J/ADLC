// Calls the platform API with a personal access token. Knows nothing about VS Code.
import {
  API_BASE_PATH,
  ApiErrorSchema,
  AUDIT_CLIENT_HEADER,
  CatalogSyncResultSchema,
  MeSchema,
  PlatformSchema,
  ProjectListSchema,
  type CatalogSyncResult,
  type Me,
  type Platform,
  type ProjectList,
  type SyncCatalogInput,
} from '@adlc/contracts'

const TIMEOUT_MS = 10_000
/** A sync sends every file, and the API may itself wait 30 seconds for the orchestrator. */
const SYNC_TIMEOUT_MS = 60_000

interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false }
}

/**
 * Why a call failed: the API refused the token, nothing useful answered, or the answer was not one this extension
 * understands.
 */
export type PlatformFailure = 'refused' | 'unreachable' | 'unexpected'

/** Its message is for the person, and never holds the token. */
export class PlatformError extends Error {
  constructor(
    readonly failure: PlatformFailure,
    message: string,
  ) {
    super(message)
    this.name = 'PlatformError'
  }
}

export class PlatformClient {
  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly timeoutMs = TIMEOUT_MS,
  ) {}

  /** Who the token belongs to. */
  async me(): Promise<Me> {
    return this.read('/me', MeSchema)
  }

  async platform(): Promise<Platform> {
    return this.read('/platform', PlatformSchema)
  }

  /** The active projects the person may see, with their role in each. */
  async projects(): Promise<ProjectList> {
    return this.read('/projects', ProjectListSchema)
  }

  /** Replaces the repository agents and skills of a project with what these files define. */
  async syncCatalog(projectKey: string, input: SyncCatalogInput): Promise<CatalogSyncResult> {
    const path = `/projects/${encodeURIComponent(projectKey)}/catalog/sync`
    const timeoutMs = Math.max(this.timeoutMs, SYNC_TIMEOUT_MS)
    return this.understand(CatalogSyncResultSchema, await this.call('POST', path, { body: input, timeoutMs }))
  }

  /** Revokes the token this client uses. */
  async revokeToken(): Promise<void> {
    await this.call('DELETE', '/tokens/current')
  }

  private async read<T>(path: string, schema: Schema<T>): Promise<T> {
    return this.understand(schema, await this.call('GET', path))
  }

  private understand<T>(schema: Schema<T>, body: unknown): T {
    const answer = schema.safeParse(body)
    if (!answer.success) throw notThePlatform(this.url)
    return answer.data
  }

  /** The JSON of a successful answer. Undefined when there is none. */
  private async call(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    { body: sent, timeoutMs = this.timeoutMs }: { body?: object; timeoutMs?: number } = {},
  ): Promise<unknown> {
    let response: Response
    let text: string
    try {
      response = await fetch(`${this.url}${API_BASE_PATH}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          [AUDIT_CLIENT_HEADER]: 'extension',
          ...(sent ? { 'content-type': 'application/json' } : {}),
        },
        ...(sent ? { body: JSON.stringify(sent) } : {}),
        // The token goes to the address the person gave, and nowhere else.
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
      })
      text = await response.text()
    } catch {
      throw new PlatformError('unreachable', `${this.url} does not answer.`)
    }
    if (response.status === 401) {
      throw new PlatformError('refused', 'The access token is not valid. It may have expired or been revoked.')
    }
    const body = parseJson(text)
    if (response.ok) return body
    const error = ApiErrorSchema.safeParse(body)
    if (response.status >= 500 || response.status === 429) {
      throw new PlatformError('unreachable', error.data?.message ?? `${this.url} is not available right now.`)
    }
    throw error.success ? new PlatformError('unexpected', error.data.message) : notThePlatform(this.url)
  }
}

const notThePlatform = (url: string) =>
  new PlatformError('unexpected', `${url} did not answer as an ADLC API of this version. Check the platform URL.`)

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
