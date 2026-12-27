// Errors a service throws to answer the caller, the handler that sends them, and the check of what a caller sent.
import type { ApiError } from '@adlc/contracts'
import type { FastifyReply, FastifyRequest } from 'fastify'

/** A refusal the caller may read. Its body follows `ApiErrorSchema`. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

/** A 429 that says when to try again, in the message and in `Retry-After`. */
export class TooManyRequests extends HttpError {
  constructor(readonly retryAfterSeconds: number) {
    const wait = retryAfterSeconds === 1 ? '1 second' : `${retryAfterSeconds} seconds`
    super(429, 'rate_limited', `Too many requests. Try again in ${wait}.`)
    this.name = 'TooManyRequests'
  }
}

export const forbidden = (message = 'You do not have permission to do that.') =>
  new HttpError(403, 'forbidden', message)

export const notFound = (message: string) => new HttpError(404, 'not_found', message)

/** A schema from the contracts, as far as `parse` needs it. */
interface Schema<T> {
  safeParse(
    data: unknown,
  ):
    | { success: true; data: T }
    | { success: false; error: { issues: readonly { path: readonly PropertyKey[]; message: string }[] } }
}

/** What the caller sent, checked against its contract. Throws a 400 that names the fields that are wrong. */
export function parse<T>(schema: Schema<T>, data: unknown, message = 'The request is not valid.'): T {
  const result = schema.safeParse(data)
  if (result.success) return result.data
  const details = result.error.issues.map((issue) => ({
    path: issue.path.map(String).join('.'),
    message: issue.message,
  }))
  throw new HttpError(400, 'invalid_request', message, details)
}

/** For the log. A database error's message holds the query, which can hold personal details, so it is left out. */
export function describeFailure(error: unknown): string {
  const cause = error instanceof Error ? (error.cause ?? error) : error
  if (!(cause instanceof Error)) return 'unknown error'
  return 'code' in cause ? `${cause.name} ${String(cause.code)}` : cause.name
}

/** For `setErrorHandler`. */
export function sendError(error: unknown, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  const send = (status: number, body: ApiError) => reply.code(status).send(body)
  if (error instanceof TooManyRequests) reply.header('retry-after', String(error.retryAfterSeconds))
  if (error instanceof HttpError) {
    const { statusCode, code, message, details } = error
    return send(statusCode, { error: code, message, ...(details === undefined ? {} : { details }) })
  }
  // Fastify's own refusals, such as a body that is not JSON.
  const status = error instanceof Error && 'statusCode' in error ? Number(error.statusCode) : 500
  if (status >= 400 && status < 500) {
    return send(status, { error: 'invalid_request', message: 'The request is not valid.' })
  }
  request.log.error({ failure: describeFailure(error) }, 'Request failed')
  return send(500, { error: 'internal_error', message: 'Something went wrong. Try again.' })
}

/** For `setNotFoundHandler`. */
export function sendNotFound(_request: FastifyRequest, reply: FastifyReply): FastifyReply {
  return reply.code(404).send({ error: 'not_found', message: 'There is nothing here.' } satisfies ApiError)
}
