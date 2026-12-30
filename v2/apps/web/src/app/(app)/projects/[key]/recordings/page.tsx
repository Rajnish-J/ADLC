import { RecordingListSchema, RecordingSummarySchema, StoryListSchema } from '@adlc/contracts'
import { redirect } from 'next/navigation'
import { LiveRefresh } from '../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { runOf } from '../insights.ts'
import { InsightView } from '../InsightView.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { RecordingFilters } from './RecordingFilters.tsx'
import { RecordingRows } from './RecordingRows.tsx'
import { filterOf, isFiltered, listHref, listPath, recordingHref, type RecordingFilter } from './recordings.ts'

export const generateMetadata = projectMetadata('recordings')

async function Recordings(props: { projectKey: string; filter: RecordingFilter; before: string | null }) {
  const { projectKey, filter, before } = props
  const returnTo = listHref(projectKey, filter)
  const [answer, storyList] = await Promise.all([
    getFromApi(listPath(projectKey, filter, before), returnTo),
    getFromApi(`/projects/${projectKey}/stories`, returnTo),
  ])
  const { recordings, workflows, nextCursor } = RecordingListSchema.parse(answer)
  const stories = StoryListSchema.parse(storyList).stories.map(({ number, key, title }) => ({ number, key, title }))
  return (
    <>
      <RecordingFilters projectKey={projectKey} filter={filter} stories={stories} workflows={workflows} />
      <RecordingRows
        projectKey={projectKey}
        recordings={recordings}
        nextCursor={nextCursor}
        filter={filter}
        filtered={isFiltered(filter)}
        isOlder={before !== null}
      />
    </>
  )
}

interface RecordingsPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function RecordingsPage({ params, searchParams }: RecordingsPageProps) {
  const path = await projectPath(params, '/recordings')
  const search = await searchParams
  const runId = runOf(search)
  // The links of the Insights of a run name only the run.
  if (runId) redirect(recordingHref(path.split('/')[2]!, runId))
  const { project, actor } = await openProject(await getMe(path), path)
  const before = RecordingSummarySchema.shape.run.shape.id.safeParse(search.before).data ?? null
  return (
    <InsightView project={project} actor={actor} insight="Recordings" runId={null}>
      <LiveRefresh projectKey={project.key} runs="all" />
      <Recordings projectKey={project.key} filter={filterOf(search)} before={before} />
    </InsightView>
  )
}
