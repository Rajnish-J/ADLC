import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { WorkFolder } from './folder.js'
import { Materials, type CatalogClient } from './material.js'

let folder: TempFolder
beforeEach(async () => {
  folder = await tempFolder()
})
afterEach(() => folder.remove())

const RUN = 'run-1'
const agents = [
  { id: 'a1', slug: 'builder', source: 'builtin', enabled: true, name: 'Built in', tools: [], instructions: 'No.' },
  {
    id: 'a2',
    slug: 'builder',
    source: 'repository',
    enabled: true,
    name: 'Our\nbuilder',
    tools: ['Read', 'Edit'],
    instructions: 'Build.',
  },
  { id: 'a3', slug: 'off', source: 'platform', enabled: false, name: 'Off', tools: [], instructions: 'No.' },
]
const skills = [{ id: 's1', slug: 'tdd', source: 'builtin', name: 'TDD', instructions: 'Test first.' }]

function materials() {
  const client = {
    agents: vi.fn(async () => ({ agents })),
    agent: async (_key: string, id: string) => agents.find((agent) => agent.id === id),
    skills: vi.fn(async () => ({ skills })),
    skill: async (_key: string, id: string) => skills.find((skill) => skill.id === id),
  }
  const call = <T>(work: (client: CatalogClient) => Promise<T>) => work(client as unknown as CatalogClient)
  return { client, materials: new Materials(call, new WorkFolder(folder.root), 'DEMO', RUN) }
}

it('writes the instructions of the agent and its skills where git does not see them', async () => {
  const { materials: made, client } = materials()
  const material = await made.prepare({ agentSlug: 'builder', skills: ['tdd', 'gone'] })
  expect(material).toEqual({
    agentFile: '.adlc/runs/run-1/agent-builder.md',
    skills: [
      { slug: 'tdd', file: '.adlc/runs/run-1/skills/tdd/SKILL.md' },
      { slug: 'gone', file: null },
    ],
  })
  // The one of the project comes before the built-in one.
  expect(await folder.read(material.agentFile!)).toBe(
    '# Our builder\n\nTools it is meant to use: Read, Edit\n\nBuild.\n',
  )
  expect(await folder.read(material.skills[0]!.file!)).toBe('# TDD\n\nTest first.\n')
  expect(await folder.read('.adlc/.gitignore')).toBe('*\n')
  await made.prepare({ agentSlug: 'builder', skills: ['tdd'] })
  expect(client.agents).toHaveBeenCalledOnce()
})

it('does without an agent that is switched off, and never makes a path of a strange name', async () => {
  const { materials: made } = materials()
  expect(await made.prepare({ agentSlug: 'off', skills: ['../../x'] })).toEqual({
    agentFile: null,
    skills: [{ slug: '../../x', file: null }],
  })
  expect(folder.exists('.adlc')).toBe(false)
})

it('tries again after the platform was away', async () => {
  const { materials: made, client } = materials()
  client.agents.mockRejectedValueOnce(new Error('away'))
  await expect(made.prepare({ agentSlug: 'builder', skills: [] })).rejects.toThrow('away')
  expect((await made.prepare({ agentSlug: 'builder', skills: [] })).agentFile).not.toBeNull()
})
