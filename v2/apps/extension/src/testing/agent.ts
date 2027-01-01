// What the coding agent of ADLC needs in a test: a model that follows a script, and agents of the catalog.
import type { AgentDetail, AgentModelEvent, AgentUsage, AskAgentModelInput, McpServer, Skill } from '@adlc/contracts'
import { uuid } from './runs.js'

const TIME = '2026-12-01T08:00:00.000Z'
const entry = (number: number, slug: string) => ({
  ...{ id: uuid(number), slug, source: 'builtin' as const, projectId: null, branch: null, sourcePath: null },
  ...{ name: slug, description: '', minProjectRole: null, issues: [], createdAt: TIME },
})
export const agentWith = (slug: string, tools: string[], more: Partial<AgentDetail> = {}): AgentDetail => ({
  ...entry(700, slug),
  ...{ instructions: `You are ${slug}.`, stage: 'implement', executionTarget: 'local', tools, model: null },
  enabled: true,
  ...more,
})
export const skillWith = (slug: string, instructions: string): Skill => ({ ...entry(701, slug), instructions })
export const serverWith = (number: number, name: string, more: Partial<McpServer> = {}): McpServer => ({
  ...{ id: uuid(number), name, transport: 'http', url: 'https://mcp.example.com', credentialHeaders: [] },
  ...{ command: null, args: [], envNames: [], enabled: true, tools: [], lastTest: null, createdAt: TIME },
  updatedAt: TIME,
  ...more,
})

/** What a model says: a text, or calls of tools. */
export type Said = string | [tool: string, input: object][]

/** A model that says one thing after the other, and "Done." when there is nothing left. */
export function script(...lines: Said[]) {
  const asked: AskAgentModelInput[] = []
  let calls = 0
  return {
    asked,
    /** Null: the provider does not count. */
    usage: { promptTokens: 100, completionTokens: 10 } as AgentUsage | null,
    lines,
    answer(input: AskAgentModelInput): AgentModelEvent[] {
      asked.push(input)
      const said = lines.shift() ?? 'Done.'
      const done = { type: 'done', model: 'small', cut: false, usage: this.usage } as const
      if (typeof said === 'string') return [{ type: 'text', text: said }, done]
      return [
        ...said.map(([name, given]) => ({
          type: 'tool_call' as const,
          call: { id: `call-${calls++}`, name, arguments: JSON.stringify(given) },
        })),
        done,
      ]
    },
  }
}
