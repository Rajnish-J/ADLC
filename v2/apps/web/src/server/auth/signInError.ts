import type { SignInErrorCode } from '@adlc/contracts'

/** Ends a sign-in with an error the person may see. `detail` is for the server log and never holds a token. */
export class SignInFailure extends Error {
  constructor(
    readonly code: SignInErrorCode,
    readonly detail?: string,
  ) {
    super(code)
    this.name = 'SignInFailure'
  }
}
