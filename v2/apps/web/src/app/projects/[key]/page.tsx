// One project. A plain page until #33 designs the app shell.
import { actorFor, PROJECT_KEY_PATTERN, ProjectDetailsSchema } from '@adlc/contracts'
import { notFound } from 'next/navigation'
import { getFromApi } from '../../../server/auth/getFromApi.ts'
import { getMe } from '../../../server/auth/getMe.ts'
import { ProjectView } from './ProjectView.tsx'

export default async function ProjectPage({ params }: { params: Promise<{ key: string }> }) {
  const key = (await params).key.toUpperCase()
  if (!PROJECT_KEY_PATTERN.test(key)) notFound()
  const path = `/projects/${key}` as const
  const [{ user }, details] = await Promise.all([getMe(path), getFromApi(path, path)])
  const { project, role } = ProjectDetailsSchema.parse(details)
  return (
    <main>
      <ProjectView project={project} actor={actorFor(user, role)} />
      <a href="/account">Back to your account</a>
    </main>
  )
}
