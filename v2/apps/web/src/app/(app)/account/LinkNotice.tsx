// How linking an account went, above the page that the person came back to.
import type { Outcome } from './account.ts'

export const LinkNotice = ({ outcome: { ok, message } }: { outcome: Outcome }) => (
  <p
    role={ok ? 'status' : 'alert'}
    className={`max-w-2xl rounded-lg px-4 py-3 text-sm ${ok ? 'bg-emerald-500/15' : 'bg-destructive/10 text-destructive'}`}
  >
    {message}
  </p>
)
