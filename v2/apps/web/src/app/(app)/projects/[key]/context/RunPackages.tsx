// The packages that the steps of one run got.
import type { RunDetail } from '@adlc/contracts'
import { PackageOpen } from 'lucide-react'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { Row, RowList } from '../../../../../components/RowList.tsx'
import { describeContext } from '../workflow/runs/[runId]/run.ts'
import { contextHref } from './context.ts'

interface RunPackagesProps {
  projectKey: string
  detail: Pick<RunDetail, 'run' | 'steps' | 'contexts'>
}

export function RunPackages({ projectKey, detail: { run, steps, contexts } }: RunPackagesProps) {
  if (contexts.length === 0) {
    return (
      <EmptyState icon={PackageOpen} title="No step of this run got context">
        It is given when an agent takes a step in VS Code. Steps that ask a person, and those with context off, get
        none.
      </EmptyState>
    )
  }
  return (
    <section aria-label="Context of the run" className="space-y-2">
      <h3 className="text-base font-medium">What the steps of this run got</h3>
      <RowList>
        {contexts.map((context) => {
          const { stepId, purpose, packageId } = context
          const step = steps.find((one) => one.stepId === stepId)
          return (
            <Row
              key={`${stepId} ${purpose}`}
              title={step ? step.label || step.nodeId : stepId}
              {...(packageId && { href: contextHref(projectKey, { package: packageId, run: run.id }) })}
              meta={describeContext(context)}
            />
          )
        })}
      </RowList>
    </section>
  )
}
