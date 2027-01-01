'use client'
// The yes to a computer. The answer of the API is a code, which goes straight to the window of VS Code that asked. It is
// worth nothing without the secret of that window.
import { AllowedComputerSchema, signedInLinkFor, type ComputerRequest } from '@adlc/contracts'
import { useState } from 'react'
import { Button } from '../../../components/ui/button.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card.tsx'

const FAILED = 'That did not work. Try again.'

interface AllowComputerProps {
  request: ComputerRequest
  /** This page, to come back to after signing in again. */
  here: string
  person: { name: string; email: string }
}

type Answer =
  | { is: 'open' | 'sending' | 'refused' }
  | { is: 'allowed'; link: string }
  | { is: 'failed'; message: string; signIn: boolean }

export function AllowComputer({ request, here, person }: AllowComputerProps) {
  const [answer, setAnswer] = useState<Answer>({ is: 'open' })

  async function allow() {
    setAnswer({ is: 'sending' })
    try {
      const response = await fetch('/api/v1/tokens/computers', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: request.name, challenge: request.challenge }),
      })
      const body = (await response.json().catch(() => null)) as { error?: string; message?: string } | null
      if (!response.ok) {
        const signIn = response.status === 401 || body?.error === 'recent_sign_in_required'
        return setAnswer({ is: 'failed', message: body?.message ?? FAILED, signIn })
      }
      const link = signedInLinkFor(request, AllowedComputerSchema.parse(body).code)
      setAnswer({ is: 'allowed', link })
      window.location.assign(link)
    } catch {
      setAnswer({ is: 'failed', message: FAILED, signIn: false })
    }
  }

  if (answer.is === 'refused') {
    return (
      <p role="status" className="max-w-2xl text-sm">
        {request.name} was not signed in. You can close this page.
      </p>
    )
  }
  if (answer.is === 'allowed') {
    return (
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Go on in VS Code</CardTitle>
          <CardDescription role="status">
            Your browser may ask whether it can open VS Code. VS Code says when it is signed in, and then you can close
            this page.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Button nativeButton={false} render={<a href={answer.link} />}>
            Open VS Code
          </Button>
          <p className="text-xs text-muted-foreground">
            The link works once and for 5 minutes. After that, start again in VS Code.
          </p>
        </CardContent>
      </Card>
    )
  }
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle className="break-words">Sign in VS Code on {request.name}?</CardTitle>
        <CardDescription>
          It can then do in ADLC what you can do, as {person.name} ({person.email}), until you remove it under Settings,
          Access tokens. It does not end by itself.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm">
          Say yes only when you started this in VS Code a moment ago, on a computer of your own.
        </p>
        {answer.is === 'failed' && (
          <p role="alert" className="text-sm text-destructive">
            {answer.message}{' '}
            {answer.signIn && (
              <a
                href={`/login?${new URLSearchParams({ returnTo: here })}`}
                className="font-medium underline underline-offset-4"
              >
                Sign in again
              </a>
            )}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button disabled={answer.is === 'sending'} onClick={() => void allow()}>
            {answer.is === 'sending' ? 'Working...' : 'Yes, sign in'}
          </Button>
          <Button variant="outline" disabled={answer.is === 'sending'} onClick={() => setAnswer({ is: 'refused' })}>
            No
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
