// The page around a sign-in, for somebody who is not signed in yet. Always dark, whatever the app's theme: `dark` here
// switches the tokens for this page.
import { Boxes } from 'lucide-react'
import type { ReactNode } from 'react'

interface SignInFrameProps {
  title: string
  description: ReactNode
  children: ReactNode
}

export const SignInFrame = ({ title, description, children }: SignInFrameProps) => (
  <main className="dark relative isolate grid min-h-svh place-items-center overflow-hidden bg-[#05060a] p-4 text-foreground">
    <div aria-hidden className="login-rays pointer-events-none absolute inset-0 -z-10" />
    <div className="flex w-full max-w-sm flex-col gap-6 rounded-3xl border border-white/10 bg-white/5 p-8 shadow-lg shadow-black/30 backdrop-blur-2xl">
      <div className="flex flex-col items-center gap-3 text-center">
        <span className="grid size-12 place-items-center rounded-2xl bg-indigo-400/15 text-indigo-300">
          <Boxes aria-hidden className="size-6" />
        </span>
        <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm break-words text-muted-foreground">{description}</p>
      </div>
      {children}
    </div>
  </main>
)

/** A way to sign in. A plain link, because it leaves the app. */
export const SignInLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a
    href={href}
    className="flex h-12 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-sm font-medium hover:bg-white/10"
  >
    {children}
  </a>
)
