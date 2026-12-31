// Every project the person can open, with search.
import { actorFor, can, ProjectListSchema } from '@adlc/contracts'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { Page } from '../../../components/Page.tsx'
import { Badge } from '../../../components/ui/badge.tsx'
import { inSource } from '../../../lib/dataSource.ts'
import { getFromApi } from '../../../server/auth/getFromApi.ts'
import { getMe } from '../../../server/auth/getMe.ts'
import { getDataSource } from '../../../server/dataSource.ts'
import { ProjectCardsSkeleton } from '../ProjectCards.tsx'
import { CreateProjectDialog } from './CreateProjectDialog.tsx'
import { ProjectSearch } from './ProjectSearch.tsx'

export const metadata: Metadata = { title: 'Projects' }

const HEADER = {
  crumbs: { section: 'Projects' },
  title: 'Projects',
  description: 'The projects you can open.',
}

async function Projects({ mayCreate }: { mayCreate: boolean }) {
  const list = ProjectListSchema.parse(await getFromApi('/projects', '/projects'))
  // Temporary: data source switch.
  const source = await getDataSource()
  const projects = list.projects.filter(({ project }) => inSource(source, project.key))
  const count = `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`
  return (
    <Page
      {...HEADER}
      badges={<Badge variant="secondary">{count}</Badge>}
      actions={mayCreate && <CreateProjectDialog />}
    >
      <ProjectSearch projects={projects} />
    </Page>
  )
}

export default async function ProjectsPage() {
  // Awaited here, so that a visitor without a session is redirected before anything is sent.
  const { user } = await getMe('/projects')
  return (
    <Suspense
      fallback={
        <Page {...HEADER}>
          <ProjectCardsSkeleton />
        </Page>
      }
    >
      <Projects mayCreate={can(actorFor(user), 'project.create')} />
    </Suspense>
  )
}
