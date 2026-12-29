// What the page says before there is an index: what will be read, and what stays here.
import type { ContextStatus } from '@adlc/contracts'
import { BrainCircuit } from 'lucide-react'
import Link from 'next/link.js'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { contextHref, indexFailure } from './context.ts'

const LINK = 'underline underline-offset-4 hover:no-underline'

export function FirstTime({ projectKey, status }: { projectKey: string; status: ContextStatus }) {
  const failure = indexFailure(status)
  return (
    <div className="space-y-6">
      {!status.linked ? (
        <EmptyState icon={BrainCircuit} title="No repository linked">
          An agent gets its context from the code of the project.{' '}
          <Link href={`/projects/${projectKey}/code`} className={LINK}>
            Link a repository on the Code tab
          </Link>
          . Its code is then read here, and new code after each sync.
        </EmptyState>
      ) : failure ? (
        <EmptyState icon={BrainCircuit} title="The code could not be read">
          {failure} See{' '}
          <Link href={contextHref(projectKey, { view: 'health' })} className={LINK}>
            Health
          </Link>{' '}
          to try again.
        </EmptyState>
      ) : (
        <EmptyState icon={BrainCircuit} title="The code is not here yet">
          It is read after the first sync of the repository. This page then shows it on its own. The{' '}
          <Link href={`/projects/${projectKey}/code`} className={LINK}>
            Code tab
          </Link>{' '}
          says how the sync went.
        </EmptyState>
      )}
      <div className="mx-auto grid max-w-3xl gap-6 text-sm sm:grid-cols-2">
        <section className="space-y-2">
          <h3 className="font-medium">What is read</h3>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>
              Functions, classes and tables of TypeScript, JavaScript, Python and SQL files, and how they are related.
            </li>
            <li>The words of all other text files.</li>
            <li>Which files often changed in the same commit.</li>
            <li>Never files that look like they hold secrets.</li>
          </ul>
        </section>
        <section className="space-y-2">
          <h3 className="font-medium">What goes to the AI provider</h3>
          <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
            <li>
              {status.settings.embeddings
                ? 'The code, in small pieces, to find it by its meaning. An owner switched that on.'
                : 'Nothing, until an owner switches on the search by meaning.'}
            </li>
            <li>An owner first sees how many files and pieces that would be.</li>
            <li>A coding agent on a computer gets the pieces for its step, as it gets the files it opens.</li>
          </ul>
        </section>
      </div>
    </div>
  )
}
