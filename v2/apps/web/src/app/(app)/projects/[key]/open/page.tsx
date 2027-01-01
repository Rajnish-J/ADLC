// The link to send to somebody: it opens VS Code with the project, a story or a run, or says how to get VS Code (#238).
import { OpenTargetSchema, openPageFor, RunDetailSchema, StoryDetailsSchema, type OpenTarget } from '@adlc/contracts'
import { notFound } from 'next/navigation'
import { getFromApi } from '../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../server/auth/getMe.ts'
import { openProject, projectKeyOf, projectMetadata, type ProjectPageProps } from '../openProject.ts'
import { ProjectFrame } from '../ProjectFrame.tsx'
import { OpenHelp } from './OpenInVsCode.tsx'

interface OpenPageProps extends ProjectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export const generateMetadata = projectMetadata('in VS Code')

/** Shows the 404 page when the person cannot see it. */
async function nameOf({ project, story, run }: OpenTarget, returnTo: `/projects/${string}`): Promise<string> {
  if (story !== undefined) {
    const details = await getFromApi(`/projects/${project}/stories/${story}`, returnTo)
    const { key, title } = StoryDetailsSchema.parse(details).story
    return `${key} ${title}`
  }
  if (run === undefined) return `the project ${project}`
  const detail = RunDetailSchema.parse(await getFromApi(`/projects/${project}/runs/${run}`, returnTo))
  return `the run of ${detail.run.workflowName}`
}

export default async function OpenPage({ params, searchParams }: OpenPageProps) {
  const { story, run } = await searchParams
  const target = OpenTargetSchema.safeParse({ project: await projectKeyOf(params), story, run }).data
  if (!target) notFound()
  const path = openPageFor(target)
  const { project, actor } = await openProject(await getMe(path), path)
  const name = await nameOf(target, path)
  return (
    <ProjectFrame project={project} actor={actor} tab={target.run ? 'Workflow' : 'Stories'}>
      <p className="text-sm break-words">
        Open <strong>{name}</strong> in VS Code. It opens the folder of the project, and asks where that is the first
        time.
      </p>
      <OpenHelp target={target} action="Open VS Code" />
    </ProjectFrame>
  )
}
