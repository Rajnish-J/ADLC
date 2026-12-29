import { getMe } from '../../../../../server/auth/getMe.ts'
import { runOf } from '../insights.ts'
import { InsightView } from '../InsightView.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'

export const generateMetadata = projectMetadata('quality')

interface QualityPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function QualityPage({ params, searchParams }: QualityPageProps) {
  const path = await projectPath(params, '/quality')
  const { project, actor } = await openProject(await getMe(path), path)
  return <InsightView project={project} actor={actor} insight="Quality" runId={runOf(await searchParams)} />
}
