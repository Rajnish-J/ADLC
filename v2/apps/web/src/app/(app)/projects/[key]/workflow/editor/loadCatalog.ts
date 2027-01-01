import 'server-only'
import { AgentListSchema, AiModelsSchema, SkillListSchema } from '@adlc/contracts'
import { getFromApi } from '../../../../../../server/auth/getFromApi.ts'
import type { Catalog } from './Inspector.tsx'

/** The agents, skills and models a step can use. */
export async function loadCatalog(projectKey: string, returnTo: string): Promise<Catalog> {
  const [agents, skills, models] = await Promise.all([
    getFromApi(`/projects/${projectKey}/agents`, returnTo),
    getFromApi(`/projects/${projectKey}/skills`, returnTo),
    getFromApi('/ai/models', returnTo),
  ])
  return {
    agents: AgentListSchema.parse(agents).agents.map(({ slug, name, enabled, tools }) => ({
      slug,
      name,
      enabled,
      tools,
    })),
    skills: SkillListSchema.parse(skills).skills.map(({ slug, name }) => ({ slug, name })),
    models: AiModelsSchema.parse(models).models,
  }
}
