import {
  actorFor,
  CHAT_ASSISTANTS,
  PROJECT_ROLES,
  type ChatAssistant,
  type Me,
  type OrgRole,
  type ProjectRole,
} from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import type { ProjectAccess } from '../auth/access.js'
import { ASSISTANTS, assistantOf } from './assistants.js'
import { ALL_ON, Switches } from '../tools/switches.js'
import { definitionOf } from './tools/tool.js'
import { toolsFor, toolsOf } from './toolset.js'

const me = (orgRole: OrgRole = 'member') => ({ user: { id: 'u', orgRole } }) as Me
const access = (role: ProjectRole | null, orgRole: OrgRole = 'member') =>
  ({ project: { key: 'DEMO' }, actor: actorFor(me(orgRole).user, role) }) as ProjectAccess

const available = (name: ChatAssistant, person: Me, project: ProjectAccess | null) =>
  toolsFor(assistantOf(name), person, project, ALL_ON)
    .filter(({ info }) => info.available && info.access !== 'read')
    .map(({ info }) => info.name)

describe('the assistants', () => {
  it('are the agreed ones, each with instructions and tools that exist', () => {
    expect(ASSISTANTS.map(({ name }) => name)).toEqual([...CHAT_ASSISTANTS])
    for (const assistant of ASSISTANTS) {
      expect(assistant.instructions).toMatch(/^# /)
      const names = toolsOf(assistant).map(({ name }) => name)
      expect(new Set(names).size).toBe(names.length)
    }
  })

  it('refuse a tool that does not exist', () => {
    expect(() => toolsOf({ ...assistantOf('default'), tools: ['nothing'] })).toThrow('unknown tool')
  })

  it.each<ChatAssistant>(['default', 'portfolio', 'memory', 'repos'])('%s only reads', (name) => {
    expect(new Set(toolsOf(assistantOf(name)).map((tool) => tool.access))).toEqual(new Set(['read']))
  })

  it('name a permission on every tool that writes or drafts', () => {
    const tools = ASSISTANTS.flatMap(toolsOf).filter((tool) => tool.access !== 'read')
    expect(tools.length).toBeGreaterThan(15)
    expect(tools.filter(({ permission }) => !permission)).toEqual([])
  })

  it('describe every tool to the model as an object', () => {
    for (const tool of ASSISTANTS.flatMap(toolsOf)) {
      const { parameters } = definitionOf(tool)
      expect(parameters, tool.name).toMatchObject({ type: 'object' })
      expect(parameters).not.toHaveProperty('$schema')
    }
  })
})

describe('the tools of a person', () => {
  it('follow their role in the project', () => {
    const byRole = (name: ChatAssistant) =>
      Object.fromEntries(PROJECT_ROLES.map((role) => [role, available(name, me(), access(role))]))
    const members = ['add_member', 'update_member_role', 'remove_member']
    expect(byRole('projects')).toEqual({
      owner: ['update_project', ...members, 'archive_project'],
      lead: members,
      developer: [],
      viewer: [],
    })
    const own = ['update_story', 'transition_story', 'add_task', 'update_task', 'delete_task']
    const stories = byRole('stories')
    expect(stories.lead).toEqual(expect.arrayContaining([...own, 'assign_story', 'update_draft']))
    // A developer may change their own stories. The service checks whose it is.
    expect(stories.developer).toEqual(own)
    expect(stories.viewer).toEqual([])
    expect(byRole('agents')).toMatchObject({ developer: [], viewer: [] })
    expect(byRole('runs')).toMatchObject({ developer: ['start_run', 'cancel_run'], viewer: [] })
  })

  it('let only an organization admin draft a project', () => {
    expect(available('projects', me('org_admin'), null)).toEqual(['update_draft'])
    expect(available('projects', me(), null)).toEqual([])
    expect(available('projects', me('org_admin'), access(null, 'org_admin'))).toContain('update_draft')
  })

  it('need a project for a change, and say why something is missing', () => {
    const infos = (project: ProjectAccess | null) =>
      Object.fromEntries(toolsFor(assistantOf('stories'), me(), project, ALL_ON).map(({ info }) => [info.name, info]))
    expect(infos(null).update_story).toMatchObject({ available: false, reason: 'Pick a project first.' })
    expect(infos(null).list_stories).toMatchObject({ available: true, reason: null })
    expect(infos(access('viewer')).update_story!.reason).toBe('Your role in this project does not allow it.')
  })
  it('leave out what an admin switched off, alone or as a group', () => {
    const on = (...off: string[]) => {
      const switches = new Switches(off.map((tool) => ({ serverId: null, tool })))
      return toolsFor(assistantOf('stories'), me(), access('lead'), switches)
        .filter(({ info }) => info.available)
        .map(({ info }) => info.name)
    }
    expect(on()).toContain('update_story')
    expect(on('update_story')).not.toContain('update_story')
    expect(on('update_story')).toContain('add_task')
    expect(on('builtin/*')).toEqual([])
  })
})
