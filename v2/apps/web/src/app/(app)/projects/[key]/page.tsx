// One project.
import { actorFor, PROJECT_KEY_PATTERN, ProjectDetailsSchema } from '@adlc/contracts'
import { notFound } from 'next/navigation'
import { getFromApi } from '../../../../server/auth/getFromApi.ts'
import { getMe } from '../../../../server/auth/getMe.ts'
import { ProjectView } from './ProjectView.tsx'

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }) {
  return { title: (await params).key.toUpperCase() }
}

export default async function ProjectPage({ params }: { params: Promise<{ key: string }> }) {
  const key = (await params).key.toUpperCase()
  if (!PROJECT_KEY_PATTERN.test(key)) notFound()
  const path = `/projects/${key}` as const
  const [{ user }, details] = await Promise.all([getMe(path), getFromApi(path, path)])
  const { project, role } = ProjectDetailsSchema.parse(details)
  return <ProjectView project={project} actor={actorFor(user, role)} />
}
