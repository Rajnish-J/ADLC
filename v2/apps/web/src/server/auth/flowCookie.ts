// The cookie that ties an OAuth callback to the browser that started it (ADR 0006, OAuth flow).
import { OAuthProviderSchema } from '@adlc/contracts'
import { z } from 'zod'

export const FLOW_SECONDS = 10 * 60

const FlowSchema = z.object({
  /** A flow started with one provider cannot be finished at another one's callback. */
  provider: OAuthProviderSchema,
  state: z.string().min(1),
  codeVerifier: z.string().min(1),
  returnTo: z.string(),
  /** In milliseconds. The browser also drops the cookie, but only the server's own check counts. */
  startedAt: z.number(),
})
export type Flow = z.infer<typeof FlowSchema>

/** Plain http works only on this machine and never in production. Everywhere else the cookie needs https. */
function isLocalHttp(webUrl: string): boolean {
  const { protocol, hostname } = new URL(webUrl)
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1'
  return protocol === 'http:' && isLocal && process.env.NODE_ENV !== 'production'
}

const cookieName = (webUrl: string) => (isLocalHttp(webUrl) ? 'adlc_oauth' : '__Host-adlc_oauth')

function serialize(webUrl: string, value: string, maxAge: number): string {
  const secure = isLocalHttp(webUrl) ? '' : '; Secure'
  return `${cookieName(webUrl)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`
}

export function flowCookie(webUrl: string, flow: Flow): string {
  return serialize(webUrl, Buffer.from(JSON.stringify(flow)).toString('base64url'), FLOW_SECONDS)
}

export const clearedFlowCookie = (webUrl: string): string => serialize(webUrl, '', 0)

/** The flow this browser started, or null when there is none or it cannot be read. */
export function readFlow(webUrl: string, cookieHeader: string | null): Flow | null {
  const prefix = `${cookieName(webUrl)}=`
  const pair = (cookieHeader ?? '').split(';').find((part) => part.trim().startsWith(prefix))
  if (!pair) return null
  try {
    const json = Buffer.from(pair.trim().slice(prefix.length), 'base64url').toString()
    return FlowSchema.safeParse(JSON.parse(json)).data ?? null
  } catch {
    return null
  }
}
