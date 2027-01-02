// What comes before the yes to a computer when the person chose GitHub in VS Code (#243): signing in, or linking GitHub to
// the account they are signed in to. ADLC never links accounts by itself because their emails match (ADR 0006).
import { PLATFORM_NAME } from '@adlc/core'
import { SignInFrame, SignInLink } from '../../../components/SignInFrame.tsx'
import { Button } from '../../../components/ui/button.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card.tsx'

const withReturn = (path: string, here: string) => `${path}?${new URLSearchParams({ returnTo: here })}`

interface ChooseAccountProps {
  computer: string
  /** This page, to come back to. */
  here: string
  hasGoogle: boolean
}

/** For somebody who is not signed in. Without the second way, a person with Google could get another account. */
export const ChooseAccount = ({ computer, here, hasGoogle }: ChooseAccountProps) => (
  <SignInFrame title="Sign in to VS Code" description={`on ${computer}`}>
    <ul className="flex flex-col gap-3">
      <li>
        <SignInLink href={withReturn('/api/auth/github/start', here)}>Continue with GitHub</SignInLink>
      </li>
      {hasGoogle && (
        <li>
          <SignInLink href={withReturn('/api/auth/google/start', here)}>I use Google in {PLATFORM_NAME}</SignInLink>
        </li>
      )}
    </ul>
    {hasGoogle && (
      <p className="text-center text-xs text-muted-foreground">
        If you use Google in {PLATFORM_NAME}, sign in with it first. You are then asked once to link GitHub, and keep
        your account.
      </p>
    )}
  </SignInFrame>
)

interface LinkGitHubProps {
  here: string
  person: { name: string; email: string }
}

/** For somebody who is signed in without GitHub. A link, because reading this page must not change anything. */
export const LinkGitHub = ({ here, person }: LinkGitHubProps) => (
  <Card className="max-w-2xl">
    <CardHeader>
      <CardTitle>Link GitHub to your account?</CardTitle>
      <CardDescription className="break-words">
        You are signed in to {PLATFORM_NAME} as {person.name} ({person.email}), without GitHub. After this, GitHub signs
        you in to the same account, and you can commit as yourself. You do this once.
      </CardDescription>
    </CardHeader>
    <CardContent className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button nativeButton={false} render={<a href={withReturn('/api/auth/github/connect/start', here)} />}>
          Link GitHub
        </Button>
        <Button variant="outline" nativeButton={false} render={<a href={withReturn('/login', here)} />}>
          Use another account
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Without GitHub, close this page and sign in to VS Code with an access token from Settings, Access tokens.
      </p>
    </CardContent>
  </Card>
)
