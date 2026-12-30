// The frame of the pages of Quality: Scorecards and Benchmarks for those who lead the project, and Governance for all.
import { can, type Actor, type Project } from '@adlc/contracts'
import type { ReactNode } from 'react'
import { PillLinks } from '../../../../../components/PillLinks.tsx'
import { InsightView } from '../InsightView.tsx'
import { benchmarksHref } from './benchmarks/benchmarks.ts'
import { governanceHref } from './governance/governance.ts'
import { scorecardsHref } from './quality.ts'

interface QualityViewProps {
  project: Project
  actor: Actor
  part: 'Scorecards' | 'Benchmarks' | 'Governance'
  runId?: string | null
  children?: ReactNode
}

export function QualityView({ project, actor, part, runId = null, children }: QualityViewProps) {
  const { key } = project
  const links = [
    ...(can(actor, 'quality.view')
      ? [
          { label: 'Scorecards', href: scorecardsHref(key) },
          { label: 'Benchmarks', href: benchmarksHref(key) },
        ]
      : []),
    { label: 'Governance', href: governanceHref(key) },
  ]
  return (
    <InsightView project={project} actor={actor} insight="Quality" runId={runId}>
      <div className="flex">
        <PillLinks label="View" links={links.map((link) => ({ ...link, current: link.label === part }))} />
      </div>
      {children}
    </InsightView>
  )
}
