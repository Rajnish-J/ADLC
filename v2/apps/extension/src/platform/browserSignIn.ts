// Signing in through the browser: what this window asked for, and the answer that a link brings back (ADR 0006; #237).
// Knows nothing about VS Code. The secret stays in the memory of this window, so a link is no use to anybody else.
import { createHash, randomBytes } from 'node:crypto'
import {
  ComputerNameSchema,
  ComputerRequestSchema,
  signInPageFor,
  type ComputerRequest,
  type SignInComputerInput,
} from '@adlc/contracts'

/** How long a window waits. The person may have to sign in to the web app first. */
export const WAIT_MS = 15 * 60_000

/** What a window can send back after the person said yes, or why there is nothing. */
export type BrowserAnswer = { proof: SignInComputerInput } | { ended: 'cancelled' | 'too_late' | 'replaced' }

interface Pending {
  state: string
  verifier: string
  finish(answer: BrowserAnswer): void
}

const newKey = () => randomBytes(32).toString('base64url')

/**
 * The name of the computer as the person sees it in the browser. Other signs go, because VS Code does not keep them
 * apart from those of the address when it opens the browser.
 */
export function computerName(name: string): string {
  const visible = name
    .replace(/[^\p{L}\p{M}\p{N} ._'()-]/gu, '')
    .trim()
    .slice(0, 80)
  return ComputerNameSchema.safeParse(visible).data ?? 'This computer'
}

export class BrowserSignIn {
  private pending: Pending | null = null

  /**
   * A new request, which ends the one before. Null when links cannot come back to this editor.
   * @param editor How links to this editor start, for example `vscode`.
   * @param window The number of this window, when the editor told it.
   * @param method Set when the person chose GitHub.
   */
  ask(
    webUrl: string,
    from: { name: string; editor: string; window?: string | undefined; method?: ComputerRequest['method'] },
  ) {
    const [state, verifier] = [newKey(), newKey()]
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    const request = ComputerRequestSchema.safeParse({ ...from, challenge, state })
    if (!request.success) return null
    this.pending?.finish({ ended: 'replaced' })
    let timer: NodeJS.Timeout
    const answer = new Promise<BrowserAnswer>((resolve) => {
      const pending: Pending = {
        state,
        verifier,
        finish: (answer) => {
          clearTimeout(timer)
          if (this.pending === pending) this.pending = null
          resolve(answer)
        },
      }
      this.pending = pending
      timer = setTimeout(() => pending.finish({ ended: 'too_late' }), WAIT_MS)
      // The window can close meanwhile.
      timer.unref()
    })
    return { page: signInPageFor(webUrl, request.data), answer }
  }

  /** Takes the code of a link. False when this window did not ask for it. */
  arrive(state: string | null, code: string | null): boolean {
    const { pending } = this
    if (!pending || !code || state !== pending.state) return false
    pending.finish({ proof: { code, verifier: pending.verifier } })
    return true
  }

  cancel(): void {
    this.pending?.finish({ ended: 'cancelled' })
  }
}
