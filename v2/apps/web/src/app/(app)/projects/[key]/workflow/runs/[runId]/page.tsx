import {
  can,
  DebugSessionListSchema,
  MemberListSchema,
  ProjectRepositorySchema,
  RunDetailSchema,
  StoryListSchema,
  type Actor,
  type RunDetail,
} from '@adlc/contracts'
import { LiveRefresh } from '../../../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../../server/auth/getMe.ts'
import { OpenInVsCode } from '../../../open/OpenInVsCode.tsx'
import { openProject, projectMetadata, projectPath } from '../../../openProject.ts'
import { ProjectFrame } from '../../../ProjectFrame.tsx'
import { RunView } from './RunView.tsx'

interface RunPageProps {
  params: Promise<{ key: string; runId: string }>
}

export const generateMetadata = projectMetadata('run')

async function Run({ projectKey, actor, detail }: { projectKey: string; actor: Actor; detail: RunDetail }) {
  const returnTo = `/projects/${projectKey}/workflow/runs/${detail.run.id}`
  const { storyId } = detail.run
  const [members, debug, stories, repository] = await Promise.all([
    getFromApi(`/projects/${projectKey}/members`, returnTo),
    getFromApi(`/projects/${projectKey}/debug/sessions?runId=${detail.run.id}&limit=5`, returnTo),
    // A run knows only the id of its story, and a story is found by its number.
    storyId ? getFromApi(`/projects/${projectKey}/stories`, returnTo) : null,
    // Only for the button that opens a pull request.
    can(actor, 'pull_request.open') && detail.run.status === 'completed' && detail.changes?.branch
      ? getFromApi(`/projects/${projectKey}/repository`, returnTo)
      : null,
  ])
  return (
    <RunView
      projectKey={projectKey}
      actor={actor}
      detail={detail}
      story={stories ? (StoryListSchema.parse(stories).stories.find(({ id }) => id === storyId) ?? null) : null}
      repository={ProjectRepositorySchema.nullable().parse(repository)}
      debugSessions={DebugSessionListSchema.parse(debug).sessions}
      {...MemberListSchema.parse(members)}
    />
  )
}

export default async function RunPage({ params }: RunPageProps) {
  const runId = encodeURIComponent((await params).runId)
  const path = await projectPath(params, `/workflow/runs/${runId}`)
  const { project, actor } = await openProject(await getMe(path), path)
  // Awaited here, so that a run that does not exist answers with the 404 page.
  const detail = RunDetailSchema.parse(await getFromApi(`/projects/${project.key}/runs/${runId}`, path))
  return (
    <ProjectFrame
      project={project}
      actor={actor}
      tab="Workflow"
      actions={<OpenInVsCode target={{ project: project.key, run: detail.run.id }} />}
    >
      <LiveRefresh projectKey={project.key} runs={detail.run.id} debug={detail.run.id} />
      <Run projectKey={project.key} actor={actor} detail={detail} />
    </ProjectFrame>
  )
}
