// A run that waits at its start, because its computer does not have what the project needs.
import { environmentLinkFor, type Actor, type EnvironmentCheck, type Run } from '@adlc/contracts'
import Link from 'next/link.js'
import { Card, CardContent } from '../../../../../../../components/ui/card.tsx'
import { Check } from '../../../environments/ComputersPart.tsx'

interface EnvironmentWaitProps {
  projectKey: string
  actor: Actor
  run: Pick<Run, 'userId'>
  check: EnvironmentCheck | null
}

const LINK = 'underline underline-offset-4 hover:no-underline'

export function EnvironmentWait({ projectKey, actor, run, check }: EnvironmentWaitProps) {
  const isMine = run.userId === actor.userId
  return (
    <section aria-label="Waiting for the environment">
      <Card className="border-amber-500/40">
        <CardContent className="space-y-3 text-sm">
          <h3 className="text-base font-medium">Waiting for the environment</h3>
          {isMine ? (
            <>
              <p role="status">
                {check
                  ? 'The run goes on by itself when the check passes. Fix what is below, then check again.'
                  : 'VS Code checks whether this computer has what the project needs. The run goes on when the check passes.'}
              </p>
              {check && <Check check={check} />}
              <p className="flex flex-wrap gap-x-4 gap-y-1">
                <a href={environmentLinkFor(projectKey)} className={LINK}>
                  Check again in VS Code
                </a>
                <Link href={`/projects/${projectKey}/environments`} className={LINK}>
                  What the project needs
                </Link>
              </p>
            </>
          ) : (
            <p role="status">
              The computer of the person who started the run does not have everything that the project needs yet. Only
              they see what is missing.
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  )
}
