import { EmptyState } from '../../../../../../components/EmptyState.tsx'
import { getMe } from '../../../../../../server/auth/getMe.ts'
import { insightOf, runOf } from '../../insights.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../../openProject.ts'
import { QualityView } from '../QualityView.tsx'

export const generateMetadata = projectMetadata('governance')

interface GovernancePageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function GovernancePage({ params, searchParams }: GovernancePageProps) {
  const path = await projectPath(params, '/quality/governance')
  const { project, actor } = await openProject(await getMe(path), path)
  const { icon } = insightOf('Quality')
  return (
    <QualityView project={project} actor={actor} part="Governance" runId={runOf(await searchParams)}>
      <EmptyState icon={icon} title="This page is still being built">
        It will show the rules that the agents have to follow in this project, and what was stopped. The rules are
        checked already.
      </EmptyState>
    </QualityView>
  )
}
