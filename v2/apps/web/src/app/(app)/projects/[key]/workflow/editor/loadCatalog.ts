import 'server-only'
import { AgentListSchema, SkillListSchema } from '@adlc/contracts'
import { getFromApi } from '../../../../../../server/auth/getFromApi.ts'
import type { Catalog } from './Inspector.tsx'

/** The agents and skills a step can use. */
export async function loadCatalog(projectKey: string, returnTo: string): Promise<Catalog> {
  const [agents, skills] = await Promise.all([
    getFromApi(`/projects/${projectKey}/agents`, returnTo),
    getFromApi(`/projects/${projectKey}/skills`, returnTo),
  ])
  return {
    agents: AgentListSchema.parse(agents).agents.map(({ slug, name, enabled }) => ({ slug, name, enabled })),
    skills: SkillListSchema.parse(skills).skills.map(({ slug, name }) => ({ slug, name })),
  }
}
