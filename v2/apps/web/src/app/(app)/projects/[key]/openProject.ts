// What every page of a project needs first: the project, and what the signed-in person may do in it.
import 'server-only'
import { actorFor, PROJECT_KEY_PATTERN, ProjectDetailsSchema, type Actor, type Me, type Project } from '@adlc/contracts'
import { notFound } from 'next/navigation'
import { getFromApi } from '../../../../server/auth/getFromApi.ts'

export interface ProjectPageProps {
  params: Promise<{ key: string }>
}

export const projectKeyOf = async (params: ProjectPageProps['params']) => (await params).key.toUpperCase()

/** The title of the browser tab, such as "DEMO members". */
export const projectMetadata =
  (tab?: string) =>
  async ({ params }: ProjectPageProps) => ({
    title: [await projectKeyOf(params), tab].filter(Boolean).join(' '),
  })

/** The address of a page of the project, to come back to after signing in. `tab` is its end, such as /members. */
export const projectPath = async (params: ProjectPageProps['params'], tab: '' | `/${string}` = '') =>
  `/projects/${await projectKeyOf(params)}${tab}` as const

/** Shows the 404 page when the person cannot see the project. */
export async function openProject(
  { user }: Me,
  path: `/projects/${string}`,
): Promise<{ project: Project; actor: Actor }> {
  const key = path.split('/')[2]!
  if (!PROJECT_KEY_PATTERN.test(key)) notFound()
  const { project, role } = ProjectDetailsSchema.parse(await getFromApi(`/projects/${key}`, path))
  return { project, actor: actorFor(user, role) }
}
