import { can, GitConnectionSchema, ProjectRepositorySchema, RepoDraftSummarySchema, type Actor } from '@adlc/contracts'
import { LiveRefresh } from '../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'
import {
  BranchSchema,
  codeHref,
  controlsOf,
  locationOf,
  SyncSchema,
  usableConnections,
  type CodeLocation,
} from './code.ts'
import { CodeWorkbench } from './CodeWorkbench.tsx'
import { LinkRepositoryDialog } from './LinkRepositoryDialog.tsx'
import { NoRepository, RepositoryBar } from './RepositoryBar.tsx'

export const generateMetadata = projectMetadata('code')

interface CodeProps {
  projectKey: string
  actor: Actor
  location: CodeLocation
}

async function Code({ projectKey, actor, location }: CodeProps) {
  const returnTo = codeHref(projectKey, location)
  const api = `/projects/${projectKey}/repository` as const
  const controls = controlsOf(actor)
  const repository = ProjectRepositorySchema.nullable().parse(await getFromApi(api, returnTo))
  if (!repository) {
    // Only org admins may see the connections.
    const connections =
      controls.manage && can(actor, 'org.manage')
        ? GitConnectionSchema.array().parse(await getFromApi('/git-connections', returnTo))
        : null
    return (
      <>
        <NoRepository manage={controls.manage} />
        {controls.manage && (
          <div className="flex justify-center">
            <LinkRepositoryDialog
              projectKey={projectKey}
              connections={connections && usableConnections(connections, Date.now())}
            />
          </div>
        )}
      </>
    )
  }
  const [branches, syncs, drafts] = await Promise.all([
    getFromApi(`${api}/branches`, returnTo),
    getFromApi(`${api}/syncs`, returnTo),
    getFromApi(`${api}/drafts`, returnTo),
  ])
  return (
    <>
      <RepositoryBar projectKey={projectKey} repository={repository} controls={controls} />
      <CodeWorkbench
        key={repository.id}
        projectKey={projectKey}
        repository={repository}
        controls={controls}
        branches={BranchSchema.array().parse(branches)}
        syncs={SyncSchema.array().parse(syncs)}
        drafts={RepoDraftSummarySchema.array().parse(drafts)}
        location={location}
      />
    </>
  )
}

interface CodePageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function CodePage({ params, searchParams }: CodePageProps) {
  const path = await projectPath(params, '/code')
  const { project, actor } = await openProject(await getMe(path), path)
  return (
    <ProjectFrame project={project} actor={actor} tab="Code">
      <LiveRefresh projectKey={project.key} repo />
      <Code projectKey={project.key} actor={actor} location={locationOf(await searchParams)} />
    </ProjectFrame>
  )
}
