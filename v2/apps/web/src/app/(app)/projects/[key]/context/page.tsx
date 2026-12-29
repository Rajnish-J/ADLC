import { getMe } from '../../../../../server/auth/getMe.ts'
import { runOf } from '../insights.ts'
import { InsightView } from '../InsightView.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'

export const generateMetadata = projectMetadata('context')

interface ContextPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function ContextPage({ params, searchParams }: ContextPageProps) {
  const path = await projectPath(params, '/context')
  const { project, actor } = await openProject(await getMe(path), path)
  return <InsightView project={project} actor={actor} insight="Context" runId={runOf(await searchParams)} />
}
