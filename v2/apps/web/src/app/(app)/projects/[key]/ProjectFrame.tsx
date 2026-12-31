// The header and tabs around every page of a project.
import type { Actor, Project } from '@adlc/contracts'
import { Suspense, type ReactNode } from 'react'
import { Page } from '../../../../components/Page.tsx'
import { RowListSkeleton } from '../../../../components/RowList.tsx'
import type { InsightLabel } from './insights.ts'
import { InsightTabs } from './InsightTabs.tsx'
import { ProjectTabs, type ProjectTab } from './ProjectTabs.tsx'

interface ProjectFrameProps {
  project: Project
  actor: Actor
  tab: ProjectTab
  /** The page below the Insights tab. */
  insight?: InsightLabel
  /** Buttons at the right of the header. */
  actions?: ReactNode
  children: ReactNode
}

export function ProjectFrame({ project, actor, tab, insight, actions, children }: ProjectFrameProps) {
  const shown = insight ?? tab
  return (
    <Page
      crumbs={{ section: 'Projects', page: insight ? `${project.key} / ${insight}` : project.key }}
      title={`${project.name} (${project.key})`}
      actions={actions}
      tabs={
        <>
          <ProjectTabs projectKey={project.key} current={tab} actor={actor} />
          {insight && <InsightTabs projectKey={project.key} current={insight} />}
        </>
      }
    >
      <Suspense key={shown} fallback={<RowListSkeleton label={`Loading ${shown.toLowerCase()}`} />}>
        {children}
      </Suspense>
    </Page>
  )
}
