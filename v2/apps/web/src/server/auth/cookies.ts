// The rules every cookie of the web app follows (ADR 0006).

/** Plain http works only on this machine and never in production. Everywhere else a cookie needs https. */
function isLocalHttp(webUrl: string): boolean {
  const { protocol, hostname } = new URL(webUrl)
  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1'
  return protocol === 'http:' && isLocal && process.env.NODE_ENV !== 'production'
}

const cookieName = (webUrl: string, name: string) => (isLocalHttp(webUrl) ? name : `__Host-${name}`)

/** A `Set-Cookie` value. A `maxAge` of 0 removes the cookie. */
export function serializeCookie(webUrl: string, name: string, value: string, maxAge: number): string {
  const secure = isLocalHttp(webUrl) ? '' : '; Secure'
  return `${cookieName(webUrl, name)}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure}`
}

export function readCookie(webUrl: string, name: string, cookieHeader: string | null): string | null {
  const prefix = `${cookieName(webUrl, name)}=`
  const pair = (cookieHeader ?? '').split(';').find((part) => part.trim().startsWith(prefix))
  return pair ? pair.trim().slice(prefix.length) : null
}
