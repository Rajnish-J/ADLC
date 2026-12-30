import type { Project } from '@adlc/contracts'
import Link from 'next/link.js'
import { Card, CardContent, CardHeader, CardTitle } from '../../../../../components/ui/card.tsx'
import { governanceHref } from '../quality/governance/governance.ts'

/** Where the setting was before there was a page about rules. */
export function HarnessesMoved({ project }: { project: Pick<Project, 'key'> }) {
  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <h2>Allowed harnesses</h2>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <p>
          Which coding agents may work in this project is now with the other rules, under{' '}
          <Link
            href={`${governanceHref(project.key)}#agents`}
            className="underline underline-offset-4 hover:no-underline"
          >
            Insights, Quality, Governance
          </Link>
          .
        </p>
      </CardContent>
    </Card>
  )
}
