import { getMe } from '../../../../../server/auth/getMe.ts'
import { runOf } from '../insights.ts'
import { InsightView } from '../InsightView.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'

export const generateMetadata = projectMetadata('debug')

interface DebugPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function DebugPage({ params, searchParams }: DebugPageProps) {
  const path = await projectPath(params, '/debug')
  const { project, actor } = await openProject(await getMe(path), path)
  return <InsightView project={project} actor={actor} insight="Debug" runId={runOf(await searchParams)} />
}
