// The projects home. #34 adds "my stories" and recent runs.
import { ProjectListSchema } from '@adlc/contracts'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { Page } from '../../components/Page.tsx'
import { Badge } from '../../components/ui/badge.tsx'
import { getFromApi } from '../../server/auth/getFromApi.ts'
import { getMe } from '../../server/auth/getMe.ts'
import { ProjectCards, ProjectCardsSkeleton } from './ProjectCards.tsx'

export const metadata: Metadata = { title: 'Projects' }

const HEADER = {
  crumbs: { section: 'Projects' },
  title: 'Projects',
  description: 'The projects you can open.',
}

async function Projects() {
  const { projects } = ProjectListSchema.parse(await getFromApi('/projects'))
  const count = `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`
  return (
    <Page {...HEADER} badges={<Badge variant="secondary">{count}</Badge>}>
      <ProjectCards projects={projects} />
    </Page>
  )
}

export default async function HomePage() {
  // Awaited here, so that a visitor without a session is redirected before anything is sent.
  await getMe('/')
  return (
    <Suspense
      fallback={
        <Page {...HEADER}>
          <ProjectCardsSkeleton />
        </Page>
      }
    >
      <Projects />
    </Suspense>
  )
}
