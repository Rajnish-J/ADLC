import { getMe } from '../../../../../server/auth/getMe.ts'
import { runOf } from '../insights.ts'
import { InsightView } from '../InsightView.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'

export const generateMetadata = projectMetadata('recordings')

interface RecordingsPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function RecordingsPage({ params, searchParams }: RecordingsPageProps) {
  const path = await projectPath(params, '/recordings')
  const { project, actor } = await openProject(await getMe(path), path)
  return <InsightView project={project} actor={actor} insight="Recordings" runId={runOf(await searchParams)} />
}
