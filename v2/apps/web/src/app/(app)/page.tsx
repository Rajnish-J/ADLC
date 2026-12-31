// The dashboard: my stories, recent runs and projects.
import { MyRunListSchema, ProjectListSchema, StoryListSchema } from '@adlc/contracts'
import type { Metadata } from 'next'
import Link from 'next/link'
import { LiveRefresh } from '../../components/LiveRefresh.tsx'
import { Page } from '../../components/Page.tsx'
import { RowListSkeleton } from '../../components/RowList.tsx'
import { inSource, projectKeyOf } from '../../lib/dataSource.ts'
import { getFromApi } from '../../server/auth/getFromApi.ts'
import { getMe } from '../../server/auth/getMe.ts'
import { getDataSource } from '../../server/dataSource.ts'
import { MyStories } from './MyStories.tsx'
import { ProjectCards, ProjectCardsSkeleton } from './ProjectCards.tsx'
import { RecentRuns } from './RecentRuns.tsx'
import { Section } from './Section.tsx'

export const metadata: Metadata = { title: 'Dashboard' }

const PROJECTS_SHOWN = 6
const RUNS_SHOWN = 8

export default async function DashboardPage() {
  // Awaited here, so that a visitor without a session is redirected before anything is sent.
  await getMe('/')
  // Temporary: data source switch.
  const source = await getDataSource()
  return (
    <Page crumbs={{ section: 'Dashboard' }} title="Dashboard" description="Your work, across your projects.">
      <LiveRefresh />
      <div className="grid gap-6 lg:grid-cols-2">
        <Section
          title="My stories"
          skeleton={<RowListSkeleton label="Loading your stories" />}
          load={async () => {
            const { stories } = StoryListSchema.parse(await getFromApi('/me/stories'))
            return <MyStories stories={stories.filter(({ key }) => inSource(source, projectKeyOf(key)))} />
          }}
        />
        <Section
          title="Recent runs"
          skeleton={<RowListSkeleton label="Loading recent runs" />}
          load={async () => {
            // As many as the API gives, because some are left out here.
            const { runs } = MyRunListSchema.parse(await getFromApi('/me/runs?limit=100'))
            const shown = runs.filter(({ projectKey }) => inSource(source, projectKey))
            return <RecentRuns runs={shown.slice(0, RUNS_SHOWN)} />
          }}
        />
      </div>
      <Section
        title="Projects"
        action={
          <Link href="/projects" className="text-sm text-muted-foreground hover:text-foreground hover:underline">
            All projects
          </Link>
        }
        skeleton={<ProjectCardsSkeleton />}
        load={async () => {
          const { projects } = ProjectListSchema.parse(await getFromApi('/projects'))
          const shown = projects.filter(({ project }) => inSource(source, project.key))
          return <ProjectCards projects={shown.slice(0, PROJECTS_SHOWN)} />
        }}
      />
    </Page>
  )
}
