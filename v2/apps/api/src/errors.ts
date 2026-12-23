// Errors a service throws to answer the caller, and the handler that sends them.
import type { ApiError } from '@adlc/contracts'
import type { FastifyReply, FastifyRequest } from 'fastify'

/** A refusal the caller may read. Its body follows `ApiErrorSchema`. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'HttpError'
  }
}

export const forbidden = (message = 'You do not have permission to do that.') =>
  new HttpError(403, 'forbidden', message)

export const notFound = (message: string) => new HttpError(404, 'not_found', message)

/** For `setErrorHandler`. */
export function sendError(error: unknown, _request: FastifyRequest, reply: FastifyReply): FastifyReply {
  const send = (status: number, body: ApiError) => reply.code(status).send(body)
  if (error instanceof HttpError) return send(error.statusCode, { error: error.code, message: error.message })
  // Fastify's own refusals, such as a body that is not JSON.
  const status = error instanceof Error && 'statusCode' in error ? Number(error.statusCode) : 500
  if (status >= 400 && status < 500) {
    return send(status, { error: 'invalid_request', message: 'The request is not valid.' })
  }
  // A database error's message holds the query, so the caller never sees it.
  console.error('Request failed:', error instanceof Error ? error.name : 'unknown error')
  return send(500, { error: 'internal_error', message: 'Something went wrong. Try again.' })
}
