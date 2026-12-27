// The cookie that ties an OAuth callback to the browser that started it (ADR 0006, OAuth flow).
import { OAuthProviderSchema } from '@adlc/contracts'
import { z } from 'zod'
import { readCookie, serializeCookie } from './cookies.ts'

export const FLOW_SECONDS = 10 * 60

const FlowSchema = z.object({
  /** A flow started with one provider cannot be finished at another one's callback. */
  provider: OAuthProviderSchema,
  state: z.string().min(1),
  codeVerifier: z.string().min(1),
  returnTo: z.string(),
  /** In milliseconds. The browser also drops the cookie, but only the server's own check counts. */
  startedAt: z.number(),
  /** The hash of the session that started it, for a flow that only that session may finish. */
  sid: z.string().optional(),
})
export type Flow = z.infer<typeof FlowSchema>

const NAME = 'adlc_oauth'
/** Connecting GitHub for commits has a cookie of its own, so that neither flow can be finished as the other. */
export const CONNECT_COOKIE = 'adlc_github_connect'

export function flowCookie(webUrl: string, flow: Flow, name = NAME): string {
  const value = Buffer.from(JSON.stringify(flow)).toString('base64url')
  return serializeCookie(webUrl, name, value, FLOW_SECONDS)
}

export const clearedFlowCookie = (webUrl: string, name = NAME): string => serializeCookie(webUrl, name, '', 0)

/** The flow this browser started, or null when there is none or it cannot be read. */
export function readFlow(webUrl: string, cookieHeader: string | null, name = NAME): Flow | null {
  const value = readCookie(webUrl, name, cookieHeader)
  if (!value) return null
  try {
    const json = Buffer.from(value, 'base64url').toString()
    return FlowSchema.safeParse(JSON.parse(json)).data ?? null
  } catch {
    return null
  }
}
