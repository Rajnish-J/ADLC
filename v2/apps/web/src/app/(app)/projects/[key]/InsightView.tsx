// What every page of the Insights tab shares. A page that is not built yet says so, and what it will be for.
import type { Actor, Project } from '@adlc/contracts'
import Link from 'next/link.js'
import type { ReactNode } from 'react'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { insightOf, type InsightLabel } from './insights.ts'
import { ProjectFrame } from './ProjectFrame.tsx'

interface InsightViewProps {
  project: Project
  actor: Actor
  insight: InsightLabel
  /** The run the person came from. */
  runId: string | null
  /** Left out while the page is not built. */
  children?: ReactNode
}

export function InsightView({ project, actor, insight, runId, children }: InsightViewProps) {
  const { label, icon, question, about } = insightOf(insight)
  return (
    <ProjectFrame project={project} actor={actor} tab="Insights" insight={insight}>
      <div className="space-y-1">
        <h2 className="text-xl font-semibold tracking-tight">{label}</h2>
        <p className="text-sm text-muted-foreground">{question}</p>
        {runId && (
          <p className="text-sm">
            <Link
              href={`/projects/${project.key}/workflow/runs/${runId}`}
              className="underline underline-offset-4 hover:no-underline"
            >
              Back to the run
            </Link>
          </p>
        )}
      </div>
      {children ?? (
        <EmptyState icon={icon} title="This page is still being built">
          {about}
        </EmptyState>
      )}
    </ProjectFrame>
  )
}
