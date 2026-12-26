// The dashboard: my stories, recent runs and projects.
import { MyRunListSchema, ProjectListSchema, StoryListSchema } from '@adlc/contracts'
import type { Metadata } from 'next'
import Link from 'next/link'
import { LiveRefresh } from '../../components/LiveRefresh.tsx'
import { Page } from '../../components/Page.tsx'
import { RowListSkeleton } from '../../components/RowList.tsx'
import { getFromApi } from '../../server/auth/getFromApi.ts'
import { getMe } from '../../server/auth/getMe.ts'
import { MyStories } from './MyStories.tsx'
import { ProjectCards, ProjectCardsSkeleton } from './ProjectCards.tsx'
import { RecentRuns } from './RecentRuns.tsx'
import { Section } from './Section.tsx'

export const metadata: Metadata = { title: 'Dashboard' }

const PROJECTS_SHOWN = 6

export default async function DashboardPage() {
  // Awaited here, so that a visitor without a session is redirected before anything is sent.
  await getMe('/')
  return (
    <Page crumbs={{ section: 'Dashboard' }} title="Dashboard" description="Your work, across your projects.">
      <LiveRefresh />
      <div className="grid gap-6 lg:grid-cols-2">
        <Section
          title="My stories"
          skeleton={<RowListSkeleton label="Loading your stories" />}
          load={async () => <MyStories {...StoryListSchema.parse(await getFromApi('/me/stories'))} />}
        />
        <Section
          title="Recent runs"
          skeleton={<RowListSkeleton label="Loading recent runs" />}
          load={async () => <RecentRuns {...MyRunListSchema.parse(await getFromApi('/me/runs?limit=8'))} />}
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
          return <ProjectCards projects={projects.slice(0, PROJECTS_SHOWN)} />
        }}
      />
    </Page>
  )
}
