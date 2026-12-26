import { RunListSchema, WorkflowListSchema, type RunStatus } from '@adlc/contracts'
import { Can } from '../../../../../components/Can.tsx'
import { LiveRefresh } from '../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { WorkflowRows } from '../lists.tsx'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'
import { NewWorkflowLink } from './new/NewWorkflowLink.tsx'
import { RunFilters, RunRows } from './RunRows.tsx'
import { runQuery, runStatusOf } from './runs.ts'

export const generateMetadata = projectMetadata('workflow')

async function Workflow({ projectKey, status }: { projectKey: string; status: RunStatus | null }) {
  const [workflows, runs] = await Promise.all([
    getFromApi(`/projects/${projectKey}/workflows`, `/projects/${projectKey}/workflow`),
    getFromApi(`/projects/${projectKey}/runs${runQuery(status)}`, `/projects/${projectKey}/workflow`),
  ])
  return (
    <>
      <section aria-labelledby="workflows" className="space-y-3">
        <h2 id="workflows" className="text-base font-medium">
          Workflows
        </h2>
        <WorkflowRows projectKey={projectKey} {...WorkflowListSchema.parse(workflows)} />
      </section>
      <section aria-labelledby="runs" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="runs" className="text-base font-medium">
            Runs
          </h2>
          <RunFilters projectKey={projectKey} status={status} />
        </div>
        <RunRows key={status} projectKey={projectKey} status={status} page={RunListSchema.parse(runs)} />
      </section>
    </>
  )
}

interface WorkflowPageProps extends ProjectPageProps {
  searchParams: Promise<{ status?: string | string[] }>
}

export default async function WorkflowPage({ params, searchParams }: WorkflowPageProps) {
  const path = await projectPath(params, '/workflow')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame
      project={project}
      actor={actor}
      tab="Workflow"
      actions={
        <Can actor={actor} permission="workflow.edit">
          <NewWorkflowLink projectKey={project.key} />
        </Can>
      }
    >
      <LiveRefresh projectKey={project.key} runs="all" />
      <Workflow projectKey={project.key} status={runStatusOf((await searchParams).status)} />
    </ProjectFrame>
  )
}
