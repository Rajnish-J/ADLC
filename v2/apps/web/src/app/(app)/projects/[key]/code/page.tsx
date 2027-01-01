import {
  can,
  GitConnectionSchema,
  ProjectRepositorySchema,
  PullRequestListSchema,
  RepoDraftSummarySchema,
  type Actor,
} from '@adlc/contracts'
import { Suspense } from 'react'
import { LiveRefresh } from '../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { openProject, projectMetadata, projectPath, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'
import {
  BranchSchema,
  branchToShow,
  codeHref,
  controlsOf,
  locationOf,
  SyncSchema,
  usableConnections,
  type Branch,
  type CodeControls,
  type CodeLocation,
} from './code.ts'
import { CodeWorkbench } from './CodeWorkbench.tsx'
import { LinkRepositoryDialog } from './LinkRepositoryDialog.tsx'
import { PullRequests } from './PullRequests.tsx'
import { NoRepository, RepositoryBar } from './RepositoryBar.tsx'

export const generateMetadata = projectMetadata('code')

interface OpenPullsProps {
  projectKey: string
  controls: CodeControls
  branches: Branch[]
  defaultBranch: string | null
  /** The branch that is open. */
  branch: string | null
  returnTo: string
}

/** Of its own, because GitHub answers later than the rest of the page is there. */
async function OpenPulls({ projectKey, controls, branches, defaultBranch, branch, returnTo }: OpenPullsProps) {
  const list = await getFromApi(`/projects/${projectKey}/repository/pull-requests`, returnTo)
  const head = branch === defaultBranch ? '' : (branch ?? '')
  return (
    <PullRequests
      projectKey={projectKey}
      list={PullRequestListSchema.parse(list)}
      controls={controls}
      start={{ title: '', body: '', head, base: defaultBranch ?? '', draft: false }}
      branches={branches.map(({ name }) => name)}
      returnTo={returnTo}
    />
  )
}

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
              returnTo={returnTo}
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
  const known = BranchSchema.array().parse(branches)
  return (
    <>
      <RepositoryBar projectKey={projectKey} repository={repository} controls={controls} />
      <CodeWorkbench
        key={repository.id}
        projectKey={projectKey}
        repository={repository}
        controls={controls}
        branches={known}
        syncs={SyncSchema.array().parse(syncs)}
        drafts={RepoDraftSummarySchema.array().parse(drafts)}
        location={location}
      />
      <Suspense
        fallback={
          <p role="status" className="text-sm text-muted-foreground">
            Asking GitHub for the pull requests...
          </p>
        }
      >
        <OpenPulls
          projectKey={projectKey}
          controls={controls}
          branches={known}
          defaultBranch={repository.defaultBranch}
          branch={branchToShow(known, location.branch, repository.defaultBranch)?.name ?? null}
          returnTo={returnTo}
        />
      </Suspense>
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
