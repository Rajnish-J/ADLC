'use client'
// Creates and revokes tokens through the BFF proxy. A new token lives only in this component's state, so it is gone
// after a reload.
import {
  ACCESS_TOKEN_EXPIRY_DAYS,
  CreatedAccessTokenSchema,
  DEFAULT_ACCESS_TOKEN_EXPIRY_DAYS,
  UNUSED_COMPUTER_DAYS,
  type AccessToken,
  type CreatedAccessToken,
} from '@adlc/contracts'
import { useRouter } from 'next/navigation'
import { useState, type FormEvent } from 'react'
import { KeyRound, Laptop } from 'lucide-react'
import { toast } from 'sonner'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { Badge } from '../../../../components/ui/badge.tsx'
import { Button } from '../../../../components/ui/button.tsx'
import { Card, CardContent } from '../../../../components/ui/card.tsx'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../../../../components/ui/dialog.tsx'
import { Input } from '../../../../components/ui/input.tsx'
import { Label } from '../../../../components/ui/label.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../../components/ui/select.tsx'
import { isForgotten, sorted, usedText } from './tokens.ts'

const SIGN_IN_AGAIN = '/login?returnTo=%2Fsettings%2Ftokens'
const FAILED = 'That did not work. Try again.'

/** @param now The time of the server, so that the browser renders the same text. */
export function TokenManager({ tokens, now }: { tokens: AccessToken[]; now: number }) {
  const router = useRouter()
  const [created, setCreated] = useState<CreatedAccessToken | null>(null)
  const [problem, setProblem] = useState<{ message: string; signIn: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  const [revoking, setRevoking] = useState<AccessToken | null>(null)
  // Changed after a token is made, to put the expiry back to its default.
  const [formKey, setFormKey] = useState(0)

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
    setFormKey((key) => key + 1)
    router.refresh()
  }

  async function revoke({ id, kind }: AccessToken) {
    setRevoking(null)
    if (!(await call(`/tokens/${id}`, { method: 'DELETE' }))) return
    if (created?.accessToken.id === id) setCreated(null)
    toast.success(kind === 'computer' ? 'Computer removed' : 'Token revoked')
    router.refresh()
  }

  const { computers, copied } = sorted(tokens, now)
  const list = (shown: AccessToken[]) => (
    <ul className="max-w-2xl divide-y divide-border/60 rounded-md border bg-card/80">
      {shown.map((token) => (
        <li key={token.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-sm font-medium break-words">
              {token.name}
              {token.kind === 'token' && <code>{token.hint}…</code>}
              {isForgotten(token, now) && (
                <Badge variant="outline" className="border-amber-500/50 text-amber-700 dark:text-amber-300">
                  Not used for {UNUSED_COMPUTER_DAYS} days
                </Badge>
              )}
            </p>
            <p className="text-xs text-muted-foreground tabular-nums">{usedText(token)}</p>
          </div>
          <Button
            variant="destructive"
            size="sm"
            disabled={busy}
            aria-label={`${token.kind === 'computer' ? 'Remove' : 'Revoke'} ${token.name}`}
            onClick={() => setRevoking(token)}
          >
            {token.kind === 'computer' ? 'Remove' : 'Revoke'}
          </Button>
        </li>
      ))}
    </ul>
  )
  const isComputer = revoking?.kind === 'computer'
  const expiry = ACCESS_TOKEN_EXPIRY_DAYS.map((days) => ({ value: days, label: `${days} days` }))
  return (
    <>
      <section aria-labelledby="computers" className="space-y-3">
        <h2 id="computers" className="text-lg font-semibold">
          Computers with VS Code
        </h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          A computer stays signed in until you remove it, also when nobody uses it. Remove one that you lost, sold or
          gave away.
        </p>
        {computers.length === 0 ? (
          <div className="max-w-2xl">
            <EmptyState icon={Laptop} title="No computer is signed in">
              Run <strong>ADLC: Sign In</strong> in VS Code. It opens this web app, where you say yes.
            </EmptyState>
          </div>
        ) : (
          list(computers)
        )}
      </section>
      <div>
        <h2 className="text-lg font-semibold">Personal access tokens</h2>
        <p className="max-w-2xl text-sm text-muted-foreground">
          For scripts, and for VS Code on a computer without a browser. They always end.
        </p>
      </div>
      <Card className="max-w-2xl">
        <CardContent>
          <form onSubmit={create} className="flex flex-wrap items-end gap-4">
            <div className="min-w-52 flex-1 space-y-2">
              <Label htmlFor="token-name">
                Name <span className="text-destructive">*</span>
              </Label>
              <Input id="token-name" name="name" required maxLength={80} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="token-expiry">Expires in</Label>
              <Select key={formKey} name="expiresInDays" items={expiry} defaultValue={DEFAULT_ACCESS_TOKEN_EXPIRY_DAYS}>
                <SelectTrigger id="token-expiry" className="w-32">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {expiry.map(({ value, label }) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button type="submit" disabled={busy}>
              {busy ? 'Working...' : 'Create token'}
            </Button>
          </form>
        </CardContent>
      </Card>
      {problem && (
        <p role="alert" className="max-w-2xl text-sm text-destructive">
          {problem.message}{' '}
          {problem.signIn && (
            <a href={SIGN_IN_AGAIN} className="font-medium underline underline-offset-4">
              Sign in again
            </a>
          )}
        </p>
      )}
      {created && (
        <p role="status" className="max-w-2xl rounded-lg bg-emerald-500/15 px-4 py-3 text-sm break-all">
          Copy the token for {created.accessToken.name} now. It is not shown again: <code>{created.token}</code>
        </p>
      )}
      {copied.length === 0 ? (
        <div className="max-w-2xl">
          <EmptyState icon={KeyRound} title="No tokens yet">
            You have no tokens. Create one above to let a script work as you.
          </EmptyState>
        </div>
      ) : (
        list(copied)
      )}
      <Dialog open={revoking !== null} onOpenChange={(open) => !open && setRevoking(null)}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>
              {isComputer ? 'Remove' : 'Revoke'} "{revoking?.name}"?
            </DialogTitle>
            <DialogDescription>
              {isComputer
                ? 'VS Code is signed out there at once. Somebody has to sign in again to use ADLC on it.'
                : 'Whatever uses it stops working. This cannot be undone.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline">Cancel</Button>} />
            <Button variant="destructive" onClick={() => revoking && revoke(revoking)}>
              {isComputer ? 'Remove computer' : 'Revoke token'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
