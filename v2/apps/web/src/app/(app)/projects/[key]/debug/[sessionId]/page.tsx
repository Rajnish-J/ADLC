import {
  DebugSessionDetailSchema,
  MemberListSchema,
  type Actor,
  type DebugSessionDetail,
  type Project,
} from '@adlc/contracts'
import { LiveRefresh } from '../../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../server/auth/getMe.ts'
import { InsightView } from '../../InsightView.tsx'
import { openProject, projectMetadata, projectPath } from '../../openProject.ts'
import { SessionView } from './SessionView.tsx'

interface SessionPageProps {
  params: Promise<{ key: string; sessionId: string }>
}

export const generateMetadata = projectMetadata('failure')

async function Session({ project, actor, detail }: { project: Project; actor: Actor; detail: DebugSessionDetail }) {
  const returnTo = `/projects/${project.key}/debug/${detail.session.id}`
  const { members } = MemberListSchema.parse(await getFromApi(`/projects/${project.key}/members`, returnTo))
  const people = Object.fromEntries(members.map(({ user }) => [user.id, user.displayName]))
  return <SessionView project={project} actor={actor} detail={detail} people={people} />
}

export default async function SessionPage({ params }: SessionPageProps) {
  const id = encodeURIComponent((await params).sessionId)
  const path = await projectPath(params, `/debug/${id}`)
  const { project, actor } = await openProject(await getMe(path), path)
  // Awaited here, so that a session that does not exist answers with the 404 page.
  const answer = await getFromApi(`/projects/${project.key}/debug/sessions/${id}`, path)
  const detail = DebugSessionDetailSchema.parse(answer)
  return (
    <InsightView project={project} actor={actor} insight="Debug" runId={null}>
      <LiveRefresh projectKey={project.key} debug={detail.session.id} />
      <Session project={project} actor={actor} detail={detail} />
    </InsightView>
  )
}
