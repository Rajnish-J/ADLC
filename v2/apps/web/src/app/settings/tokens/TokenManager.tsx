'use client'
// Creates and revokes tokens through the BFF proxy. A new token lives only in this component's state, so it is gone
// after a reload.
import {
  ACCESS_TOKEN_EXPIRY_DAYS,
  CreatedAccessTokenSchema,
  DEFAULT_ACCESS_TOKEN_EXPIRY_DAYS,
  type AccessToken,
  type CreatedAccessToken,
} from '@adlc/contracts'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'

const SIGN_IN_AGAIN = '/login?returnTo=%2Fsettings%2Ftokens'
const FAILED = 'That did not work. Try again.'
/** A fixed format, so the server and the browser render the same text. */
const day = (time: string) => time.slice(0, 10)

export function TokenManager({ tokens }: { tokens: AccessToken[] }) {
  const router = useRouter()
  const [created, setCreated] = useState<CreatedAccessToken | null>(null)
  const [problem, setProblem] = useState<{ message: string; signIn: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  /** Calls the API and returns its answer, or null after showing what went wrong. */
  async function call(path: string, init: RequestInit): Promise<Response | null> {
    setBusy(true)
    setProblem(null)
    try {
      const response = await fetch(`/api/v1${path}`, init)
      if (response.ok) return response
      const body = (await response.json().catch(() => null)) as { error?: string; message?: string } | null
      const signIn = response.status === 401 || body?.error === 'recent_sign_in_required'
      setProblem({ message: body?.message ?? FAILED, signIn })
    } catch {
      setProblem({ message: FAILED, signIn: false })
    } finally {
      setBusy(false)
    }
    return null
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    setCreated(null)
    const response = await call('/tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: data.get('name'), expiresInDays: Number(data.get('expiresInDays')) }),
    })
    if (!response) return
    setCreated(CreatedAccessTokenSchema.parse(await response.json()))
    form.reset()
    router.refresh()
  }

  async function revoke({ id, name }: AccessToken) {
    if (!window.confirm(`Revoke "${name}"? Whatever uses it stops working.`)) return
    if (!(await call(`/tokens/${id}`, { method: 'DELETE' }))) return
    if (created?.accessToken.id === id) setCreated(null)
    router.refresh()
  }

  return (
    <>
      <form onSubmit={create}>
        <label>
          Name <input name="name" required maxLength={80} />
        </label>
        <label>
          Expires in{' '}
          <select name="expiresInDays" defaultValue={DEFAULT_ACCESS_TOKEN_EXPIRY_DAYS}>
            {ACCESS_TOKEN_EXPIRY_DAYS.map((days) => (
              <option key={days} value={days}>
                {days} days
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={busy}>
          Create token
        </button>
      </form>
      {problem && (
        <p role="alert">
          {problem.message} {problem.signIn && <a href={SIGN_IN_AGAIN}>Sign in again</a>}
        </p>
      )}
      {created && (
        <p role="status">
          Copy the token for {created.accessToken.name} now. It is not shown again: <code>{created.token}</code>
        </p>
      )}
      {tokens.length === 0 ? (
        <p>You have no tokens.</p>
      ) : (
        <ul>
          {tokens.map((token) => (
            <li key={token.id}>
              {token.name} (<code>{token.hint}…</code>), created {day(token.createdAt)}, expires {day(token.expiresAt)},{' '}
              {token.lastUsedAt ? `last used ${day(token.lastUsedAt)}` : 'never used'}{' '}
              <button type="button" disabled={busy} onClick={() => revoke(token)}>
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
