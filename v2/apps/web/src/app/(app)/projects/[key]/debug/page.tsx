import { DebugSessionListSchema, DebugSessionSchema, FlakyTestListSchema, StoryListSchema } from '@adlc/contracts'
import { LiveRefresh } from '../../../../../components/LiveRefresh.tsx'
import { PillLinks } from '../../../../../components/PillLinks.tsx'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { InsightView } from '../InsightView.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { apiPath, filterOf, isFiltered, pagePath, type DebugFilter } from './debug.ts'
import { DebugFilters } from './DebugFilters.tsx'
import { DebugRows, FlakyRows } from './DebugRows.tsx'

export const generateMetadata = projectMetadata('debug')

async function Failures(props: { projectKey: string; filter: DebugFilter; before: string | null }) {
  const { projectKey, filter, before } = props
  const returnTo = pagePath(projectKey, filter)
  const [list, storyList] = await Promise.all([
    getFromApi(apiPath(projectKey, filter, before), returnTo),
    getFromApi(`/projects/${projectKey}/stories`, returnTo),
  ])
  const stories = StoryListSchema.parse(storyList).stories.map(({ number, key, title }) => ({ number, key, title }))
  return (
    <>
      <DebugFilters projectKey={projectKey} filter={filter} stories={stories} />
      <DebugRows
        projectKey={projectKey}
        filter={filter}
        filtered={isFiltered(filter)}
        isOlder={before !== null}
        {...DebugSessionListSchema.parse(list)}
      />
    </>
  )
}

async function Flaky({ projectKey }: { projectKey: string }) {
  const path = `/projects/${projectKey}/debug` as const
  return <FlakyRows {...FlakyTestListSchema.parse(await getFromApi(`${path}/flaky-tests`, `${path}?view=flaky`))} />
}

interface DebugPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function DebugPage({ params, searchParams }: DebugPageProps) {
  const path = await projectPath(params, '/debug')
  const { project, actor } = await openProject(await getMe(path), path)
  const search = await searchParams
  const filter = filterOf(search)
  const isFlaky = search.view === 'flaky'
  const before = DebugSessionSchema.shape.id.safeParse(search.before).data ?? null
  return (
    <InsightView project={project} actor={actor} insight="Debug" runId={filter.run}>
      <LiveRefresh projectKey={project.key} debug="all" />
      <div className="flex">
        <PillLinks
          label="View"
          links={[
            { label: 'Failures', href: path, current: !isFlaky },
            { label: 'Flaky tests', href: `${path}?view=flaky`, current: isFlaky },
          ]}
        />
      </div>
      {isFlaky ? (
        <Flaky projectKey={project.key} />
      ) : (
        <Failures projectKey={project.key} filter={filter} before={before} />
      )}
    </InsightView>
  )
}
