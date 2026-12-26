// The header and tabs around every page of a project.
import type { Actor, Project } from '@adlc/contracts'
import { Suspense, type ReactNode } from 'react'
import { Page } from '../../../../components/Page.tsx'
import { RowListSkeleton } from '../../../../components/RowList.tsx'
import { ProjectTabs, type ProjectTab } from './ProjectTabs.tsx'

interface ProjectFrameProps {
  project: Project
  actor: Actor
  tab: ProjectTab
  /** Buttons at the right of the header. */
  actions?: ReactNode
  children: ReactNode
}

export function ProjectFrame({ project, actor, tab, actions, children }: ProjectFrameProps) {
  return (
    <Page
      crumbs={{ section: 'Projects', page: project.key }}
      title={`${project.name} (${project.key})`}
      actions={actions}
      tabs={<ProjectTabs projectKey={project.key} current={tab} actor={actor} />}
    >
      <Suspense key={tab} fallback={<RowListSkeleton label={`Loading ${tab.toLowerCase()}`} />}>
        {children}
      </Suspense>
    </Page>
  )
}
