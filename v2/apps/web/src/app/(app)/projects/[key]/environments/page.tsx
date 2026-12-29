import { getMe } from '../../../../../server/auth/getMe.ts'
import { runOf } from '../insights.ts'
import { InsightView } from '../InsightView.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'

export const generateMetadata = projectMetadata('environments')

interface EnvironmentsPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function EnvironmentsPage({ params, searchParams }: EnvironmentsPageProps) {
  const path = await projectPath(params, '/environments')
  const { project, actor } = await openProject(await getMe(path), path)
  return <InsightView project={project} actor={actor} insight="Environments" runId={runOf(await searchParams)} />
}
