import {
  GuidelinesOverviewSchema,
  PolicyExceptionListSchema,
  PolicyOverviewSchema,
  PolicyProblemListSchema,
} from '@adlc/contracts'
import { LiveRefresh } from '../../../../../../components/LiveRefresh.tsx'
import { queryOf } from '../../../../../../lib/forms.ts'
import { getFromApi } from '../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../server/auth/getMe.ts'
import { runOf } from '../../insights.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../../openProject.ts'
import { QualityView } from '../QualityView.tsx'
import { governanceHref, policiesPath, problemsPageOf } from './governance.ts'
import { GovernanceView } from './GovernanceView.tsx'

export const generateMetadata = projectMetadata('governance')

interface GovernancePageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function GovernancePage({ params, searchParams }: GovernancePageProps) {
  const path = await projectPath(params, '/quality/governance')
  const { project, actor } = await openProject(await getMe(path), path)
  const search = await searchParams
  const [runId, page] = [runOf(search), problemsPageOf(search)]
  const returnTo = governanceHref(project.key, runId, page > 1 ? page : null)
  const policies = policiesPath(project.key)
  const [overview, guidelines, problems, exceptions] = await Promise.all([
    getFromApi(policies, returnTo),
    getFromApi(`/projects/${project.key}/guidelines`, returnTo),
    getFromApi(`${policies}/problems${queryOf({ runId, page })}`, returnTo),
    getFromApi(`${policies}/exceptions`, returnTo),
  ])
  return (
    <QualityView project={project} actor={actor} part="Governance" runId={runId}>
      <LiveRefresh projectKey={project.key} runs="all" />
      <GovernanceView
        project={project}
        actor={actor}
        policies={PolicyOverviewSchema.parse(overview)}
        guidelines={GuidelinesOverviewSchema.parse(guidelines)}
        problems={PolicyProblemListSchema.parse(problems)}
        exceptions={PolicyExceptionListSchema.parse(exceptions).exceptions}
        page={page}
        runId={runId}
        now={new Date().toISOString()}
      />
    </QualityView>
  )
}
