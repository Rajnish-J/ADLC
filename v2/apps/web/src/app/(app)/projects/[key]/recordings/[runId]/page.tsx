import { RecordingAboutSchema } from '@adlc/contracts'
import { LiveRefresh } from '../../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../server/auth/getMe.ts'
import { InsightView } from '../../InsightView.tsx'
import { openProject, projectMetadata, projectPath } from '../../openProject.ts'
import { placeOf, recordingHref } from '../recordings.ts'
import { RecordingView } from './RecordingView.tsx'

interface RecordingPageProps {
  params: Promise<{ key: string; runId: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export const generateMetadata = projectMetadata('recording')

export default async function RecordingPage({ params, searchParams }: RecordingPageProps) {
  const runId = encodeURIComponent((await params).runId)
  const path = await projectPath(params, `/recordings/${runId}`)
  const place = placeOf(await searchParams)
  const { project, actor } = await openProject(await getMe(path), path)
  // Awaited here, so that a run that does not exist answers with the 404 page.
  const about = RecordingAboutSchema.parse(
    await getFromApi(
      `/projects/${project.key}/runs/${runId}/recording/about`,
      place ? recordingHref(project.key, runId, place) : path,
    ),
  )
  return (
    <InsightView project={project} actor={actor} insight="Recordings" runId={null}>
      <LiveRefresh projectKey={project.key} runs={about.run.id} />
      <RecordingView project={project} about={about} place={place} />
    </InsightView>
  )
}
