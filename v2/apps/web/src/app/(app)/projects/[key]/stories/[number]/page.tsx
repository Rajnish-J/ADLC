import {
  MemberListSchema,
  StoryActivityPageSchema,
  StoryDetailsSchema,
  storyKey,
  TaskListSchema,
  type Actor,
  type StoryDetails,
} from '@adlc/contracts'
import { notFound } from 'next/navigation'
import { LiveRefresh } from '../../../../../../components/LiveRefresh.tsx'
import { getFromApi } from '../../../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../../../server/auth/getMe.ts'
import { OpenInVsCode } from '../../open/OpenInVsCode.tsx'
import { openProject, projectKeyOf, projectPath } from '../../openProject.ts'
import { ProjectFrame } from '../../ProjectFrame.tsx'
import { StoryView } from './StoryView.tsx'

interface StoryPageProps {
  params: Promise<{ key: string; number: string }>
}

export async function generateMetadata({ params }: StoryPageProps) {
  return { title: storyKey(await projectKeyOf(params), Number((await params).number)) }
}

interface StoryProps {
  projectKey: string
  actor: Actor
  details: StoryDetails
}

async function Story({ projectKey, actor, details }: StoryProps) {
  const project = `/projects/${projectKey}` as const
  const story = `${project}/stories/${details.story.number}` as const
  const [tasks, activity, members] = await Promise.all([
    getFromApi(`${story}/tasks`, story),
    getFromApi(`${story}/activity`, story),
    getFromApi(`${project}/members`, story),
  ])
  return (
    <StoryView
      projectKey={projectKey}
      actor={actor}
      {...details}
      {...TaskListSchema.parse(tasks)}
      {...MemberListSchema.parse(members)}
      activity={StoryActivityPageSchema.parse(activity)}
    />
  )
}

export default async function StoryPage({ params }: StoryPageProps) {
  const { number } = await params
  if (!/^[1-9]\d*$/.test(number)) notFound()
  const path = await projectPath(params, `/stories/${number}`)
  const { project, actor } = await openProject(await getMe(path), path)
  // Awaited here, so that a story that does not exist answers with the 404 page.
  const details = StoryDetailsSchema.parse(await getFromApi(path, path))
  return (
    <ProjectFrame
      project={project}
      actor={actor}
      tab="Stories"
      actions={<OpenInVsCode target={{ project: project.key, story: details.story.number }} />}
    >
      <LiveRefresh projectKey={project.key} storyNumber={details.story.number} />
      <Story projectKey={project.key} actor={actor} details={details} />
    </ProjectFrame>
  )
}
