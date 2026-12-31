// One part of the dashboard. It loads on its own, and when it fails the other parts still show.
import { unstable_rethrow } from 'next/navigation.js'
import { Suspense, type ReactNode } from 'react'
import { SectionError } from './SectionError.tsx'

/** What `load` returns, or an error card in its place. */
export async function Loaded({ title, load }: { title: string; load: () => Promise<ReactNode> }) {
  try {
    return await load()
  } catch (error) {
    // Going to /login is thrown too.
    unstable_rethrow(error)
    console.error(`The dashboard could not load "${title}"`, error)
    return <SectionError title={title} />
  }
}

interface SectionProps {
  title: string
  /** At the right of the title. */
  action?: ReactNode
  skeleton: ReactNode
  load: () => Promise<ReactNode>
}

export function Section({ title, action, skeleton, load }: SectionProps) {
  return (
    <section aria-label={title} className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-medium">{title}</h2>
        {action}
      </div>
      <Suspense fallback={skeleton}>
        <Loaded title={title} load={load} />
      </Suspense>
    </section>
  )
}
