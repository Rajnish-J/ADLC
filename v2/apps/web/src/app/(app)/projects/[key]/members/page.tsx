import { can, MemberListSchema, OrgMembersSchema, type Actor } from '@adlc/contracts'
import { LiveRefresh } from '../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'
import { AddMemberDialog } from './AddMemberDialog.tsx'
import { candidates } from './members.ts'
import { MembersTable } from './MembersTable.tsx'

export const generateMetadata = projectMetadata('members')

async function Members({ projectKey, actor }: { projectKey: string; actor: Actor }) {
  const path = `/projects/${projectKey}/members` as const
  const mayAdd = can(actor, 'project.manage_members')
  const [answer, directory] = await Promise.all([getFromApi(path, path), mayAdd && getFromApi('/org/members', path)])
  const { members } = MemberListSchema.parse(answer)
  return (
    <>
      {mayAdd && (
        <div className="flex justify-end">
          <AddMemberDialog
            projectKey={projectKey}
            actor={actor}
            people={candidates(OrgMembersSchema.parse(directory).users, members)}
          />
        </div>
      )}
      <MembersTable projectKey={projectKey} actor={actor} members={members} />
    </>
  )
}

export default async function MembersPage({ params }: ProjectPageProps) {
  const path = await projectPath(params, '/members')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame project={project} actor={actor} tab="Members">
      <LiveRefresh projectKey={project.key} />
      <Members projectKey={project.key} actor={actor} />
    </ProjectFrame>
  )
}
