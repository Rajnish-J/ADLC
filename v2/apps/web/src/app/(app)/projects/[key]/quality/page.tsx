import { can } from '@adlc/contracts'
import { redirect } from 'next/navigation'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { runOf } from '../insights.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { governanceHref } from './governance/governance.ts'
import { scorecardsHref } from './quality.ts'

export const generateMetadata = projectMetadata('quality')

interface QualityPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

/** Leads to the first page of Quality that the person may see. What it says about a run is on Governance. */
export default async function QualityPage({ params, searchParams }: QualityPageProps) {
  const path = await projectPath(params, '/quality')
  const { project, actor } = await openProject(await getMe(path), path)
  const runId = runOf(await searchParams)
  redirect(!runId && can(actor, 'quality.view') ? scorecardsHref(project.key) : governanceHref(project.key, runId))
}
