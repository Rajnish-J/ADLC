import { AuditPageSchema, can, OrgMembersSchema, StoryListSchema } from '@adlc/contracts'
import { Activity } from 'lucide-react'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { LiveRefresh } from '../../../../../components/LiveRefresh.tsx'
import { PillLinks } from '../../../../../components/PillLinks.tsx'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'
import {
  ACTIVITY_VIEWS,
  auditQuery,
  filterOf,
  pageQuery,
  viewOf,
  type ActivityFilter,
  type ActivityView,
  type SearchParams,
} from './activity.ts'
import { ActivityFilters } from './ActivityFilters.tsx'
import { ActivityLog } from './ActivityLog.tsx'

export const generateMetadata = projectMetadata('activity')

const VIEW_NAMES: Record<ActivityView, string> = { feed: 'Feed', audit: 'Audit log' }

interface ProjectActivityProps {
  projectKey: string
  view: ActivityView
  filter: ActivityFilter
}

async function ProjectActivity({ projectKey, view, filter }: ProjectActivityProps) {
  const path = `/projects/${projectKey}/activity` as const
  const [audit, directory, stories] = await Promise.all([
    getFromApi(`/projects/${projectKey}/audit${auditQuery(filter)}`, path),
    getFromApi('/org/members', path),
    getFromApi(`/projects/${projectKey}/stories`, path),
  ])
  const { users } = OrgMembersSchema.parse(directory)
  const names = {
    people: Object.fromEntries(users.map(({ id, displayName }) => [id, displayName])),
    stories: Object.fromEntries(StoryListSchema.parse(stories).stories.map(({ id, key }) => [id, key])),
  }
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <ActivityFilters
          projectKey={projectKey}
          view={view}
          filter={filter}
          people={users.map(({ id, displayName, email }) => ({ value: id, label: `${displayName} (${email})` }))}
        />
        <PillLinks
          label="View"
          links={ACTIVITY_VIEWS.map((one) => ({
            label: VIEW_NAMES[one],
            href: `${path}${pageQuery(one, filter)}`,
            current: one === view,
          }))}
        />
      </div>
      <ActivityLog
        key={auditQuery(filter)}
        projectKey={projectKey}
        view={view}
        filter={filter}
        page={AuditPageSchema.parse(audit)}
        names={names}
      />
    </>
  )
}

interface ActivityPageProps extends ProjectPageProps {
  searchParams: Promise<SearchParams>
}

export default async function ActivityPage({ params, searchParams }: ActivityPageProps) {
  const path = await projectPath(params, '/activity')
  const { project, actor } = await openProject(await getMe(path), path)
  const search = await searchParams
  return (
    <ProjectFrame project={project} actor={actor} tab="Activity">
      {can(actor, 'audit.view') ? (
        <>
          <LiveRefresh projectKey={project.key} />
          <ProjectActivity projectKey={project.key} view={viewOf(search)} filter={filterOf(search)} />
        </>
      ) : (
        <NoAccess />
      )}
    </ProjectFrame>
  )
}

const NoAccess = () => (
  <EmptyState icon={Activity} title="You cannot see this">
    Only leads, owners and org admins can see the activity of a project.
  </EmptyState>
)
