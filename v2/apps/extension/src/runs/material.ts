// The instructions of the agent and the skills of a step. The platform has them, and a harness reads files, so they are
// written to a folder of the run that git ignores.
import { SlugSchema, type AgentDetail, type HarnessAssignment, type Skill } from '@adlc/contracts'
import { RUNS_FOLDER } from '../mcp/hooks.js'
import type { PlatformClient } from '../platform/client.js'
import type { WorkFolder } from './folder.js'

export type CatalogClient = Pick<PlatformClient, 'agents' | 'agent' | 'skills' | 'skill'>
export type CallPlatform<Client> = <T>(work: (client: Client) => Promise<T>) => Promise<T>

export interface Material {
  /** Null when the platform has no such agent any more. */
  agentFile: string | null
  skills: { slug: string; file: string | null }[]
}

export const runFolder = (runId: string) => `${RUNS_FOLDER}/runs/${runId}`

/** One line of a file's head. */
const line = (text: string) => text.replace(/\s+/g, ' ').trim()

/** An entry of the project comes before one of the platform with the same slug, as in the web app. */
function pick<Entry extends { slug: string; source: string }>(entries: Entry[], slug: string): Entry | undefined {
  const named = entries.filter((entry) => entry.slug === slug)
  return named.find(({ source }) => source !== 'builtin') ?? named[0]
}

export class Materials {
  /** By the file it goes to. Instructions stay the same for the whole run. */
  private readonly files = new Map<string, Promise<string | null>>()

  constructor(
    private readonly call: CallPlatform<CatalogClient>,
    private readonly folder: WorkFolder,
    private readonly projectKey: string,
    private readonly runId: string,
  ) {}

  /** Throws when the platform cannot be reached. */
  async prepare({ agentSlug, skills }: Pick<HarnessAssignment, 'agentSlug' | 'skills'>): Promise<Material> {
    const [agentFile, ...skillFiles] = await Promise.all([
      this.once(agentSlug, `agent-${agentSlug}.md`, (slug) => this.agentText(slug)),
      ...skills.map((slug) => this.once(slug, `skills/${slug}/SKILL.md`, (known) => this.skillText(known))),
    ])
    return { agentFile: agentFile!, skills: skills.map((slug, index) => ({ slug, file: skillFiles[index]! })) }
  }

  private once(slug: string, name: string, load: (slug: string) => Promise<string | null>): Promise<string | null> {
    // A slug becomes part of a path, and the protocol does not promise its form.
    if (!SlugSchema.safeParse(slug).success) return Promise.resolve(null)
    const path = `${runFolder(this.runId)}/${name}`
    let file = this.files.get(path)
    if (!file) {
      file = this.save(path, () => load(slug))
      this.files.set(path, file)
      file.catch(() => this.files.delete(path))
    }
    return file
  }

  private async save(path: string, load: () => Promise<string | null>): Promise<string | null> {
    const text = await load()
    if (text === null) return null
    await ignoreRunsFolder(this.folder)
    await this.folder.write(path, text)
    return path
  }

  /** The agent of a step. Null when the platform has no such agent any more. */
  agentOf(slug: string): Promise<AgentDetail | null> {
    return this.call(async (client) => {
      const { agents } = await client.agents(this.projectKey)
      const listed = pick(
        agents.filter(({ enabled }) => enabled),
        slug,
      )
      return listed ? client.agent(this.projectKey, listed.id) : null
    })
  }

  skillOf(slug: string): Promise<Skill | null> {
    return this.call(async (client) => {
      const listed = pick((await client.skills(this.projectKey)).skills, slug)
      return listed ? client.skill(this.projectKey, listed.id) : null
    })
  }

  private async agentText(slug: string): Promise<string | null> {
    const agent = await this.agentOf(slug)
    if (!agent) return null
    const tools = agent.tools.length > 0 ? `Tools it is meant to use: ${line(agent.tools.join(', '))}\n\n` : ''
    return `# ${line(agent.name)}\n\n${tools}${agent.instructions}\n`
  }

  private async skillText(slug: string): Promise<string | null> {
    const skill = await this.skillOf(slug)
    return skill && `# ${line(skill.name)}\n\n${skill.instructions}\n`
  }
}

/** Git ignores the folder by a file in it, so nothing of the project changes. */
export async function ignoreRunsFolder(folder: WorkFolder): Promise<void> {
  const path = `${RUNS_FOLDER}/.gitignore`
  if ((await folder.read(path)) === null) await folder.write(path, '*\n')
}
