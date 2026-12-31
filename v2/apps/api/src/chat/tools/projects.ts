// Projects, their members, and the overview of all of them.
import { AddMemberInputSchema, UpdateMemberInputSchema, UpdateProjectInputSchema } from '@adlc/contracts'
import { z } from 'zod'
import {
  addMember,
  archiveProject,
  getProject,
  listMembers,
  listProjects,
  removeMember,
  updateMember,
  updateProject,
} from '../../projects/service.js'
import { listRuns } from '../../runs/service.js'
import { listStories } from '../../stories/service.js'
import { keyOf, projectField, readTool, writeTool } from './tool.js'

const OVERVIEW_PROJECTS = 25
const userId = z.uuid().describe('The id of a member, from get_project.')

export const projectTools = [
  readTool({
    name: 'list_projects',
    label: 'List projects',
    description: 'Lists the active projects the person can see, with their key, name and the role of the person.',
    input: z.strictObject({}),
    run: async ({ deps, caller }) =>
      (await listProjects(deps.db, caller.me)).projects.map(({ project, role }) => ({
        key: project.key,
        name: project.name,
        description: project.description,
        role,
      })),
  }),
  readTool({
    name: 'get_project',
    label: 'Look up a project',
    description: 'Gives the details of a project and its members with their roles and ids.',
    input: z.strictObject(projectField),
    run: async (context, { project }) => {
      const { deps, caller } = context
      const key = keyOf(context, project)
      const [details, { members }] = await Promise.all([
        getProject(deps.db, caller.me, key),
        listMembers(deps.db, caller.me, key),
      ])
      const { name, description, createdAt } = details.project
      return {
        key: details.project.key,
        name,
        description,
        createdAt,
        role: details.role,
        members: members.map(({ user, role }) => ({ id: user.id, name: user.displayName, role })),
      }
    },
  }),
  readTool({
    name: 'portfolio_summary',
    label: 'Portfolio overview',
    description:
      'Gives, for every project the person can see: stories by status, how many are blocked, overdue, or ready with nobody on them, and the latest runs by status. Start here for questions across projects.',
    input: z.strictObject({}),
    run: async ({ deps, caller }) => {
      const { projects } = await listProjects(deps.db, caller.me)
      const today = new Date().toISOString().slice(0, 10)
      const summaries = []
      for (const { project } of projects.slice(0, OVERVIEW_PROJECTS)) {
        const { stories } = await listStories(deps.db, caller.me, project.key)
        const { runs } = await listRuns(deps.db, caller.me, project.key, { limit: 50 })
        const open = stories.filter(({ status }) => status !== 'done')
        summaries.push({
          key: project.key,
          name: project.name,
          storiesByStatus: countBy(stories.map(({ status }) => status)),
          blocked: open.filter(({ isBlocked }) => isBlocked).map(({ key }) => key),
          overdue: open.filter(({ dueDate }) => dueDate !== null && dueDate < today).map(({ key }) => key),
          readyAndUnassigned: open.filter((s) => s.status === 'ready' && !s.assignee).map(({ key }) => key),
          latestRunsByStatus: countBy(runs.map(({ status }) => status)),
        })
      }
      return { projects: summaries, notShown: Math.max(projects.length - OVERVIEW_PROJECTS, 0) }
    },
  }),
  writeTool({
    name: 'update_project',
    label: 'Change project details',
    permission: 'project.update',
    description: 'Changes the name or description of the project.',
    input: UpdateProjectInputSchema.refine((input) => input.settings === undefined, {
      message: 'Settings cannot be changed here.',
    }),
    shownInput: z.strictObject({
      name: z.string().max(200).optional(),
      description: z.string().max(10_000).optional(),
    }),
    run: ({ deps, caller, access }, input) => updateProject(deps.db, caller, access.project.key, input, deps.bus),
  }),
  writeTool({
    name: 'add_member',
    label: 'Add a member',
    permission: 'project.manage_members',
    description: 'Adds someone who already has an account to the project, by email address.',
    input: AddMemberInputSchema,
    run: ({ deps, caller, access }, input) => addMember(deps.db, caller, access.project.key, input, deps.bus),
  }),
  writeTool({
    name: 'update_member_role',
    label: "Change a member's role",
    permission: 'project.manage_members',
    description: 'Changes the role of a member of the project.',
    input: UpdateMemberInputSchema.extend({ userId }),
    run: ({ deps, caller, access }, { userId, role }) =>
      updateMember(deps.db, caller, access.project.key, userId, { role }, deps.bus, deps.orchestrator),
  }),
  writeTool({
    name: 'remove_member',
    label: 'Remove a member',
    permission: 'project.manage_members',
    description: 'Removes a member from the project.',
    input: z.strictObject({ userId }),
    run: async ({ deps, caller, access }, { userId }) => {
      await removeMember(deps.db, caller, access.project.key, userId, deps.bus, deps.orchestrator)
      return { removed: userId }
    },
  }),
  writeTool({
    name: 'archive_project',
    label: 'Archive the project',
    permission: 'project.update',
    description: 'Hides the project from everyone. Nothing in it is deleted, but it cannot be undone in a chat.',
    input: z.strictObject({}),
    run: ({ deps, caller, access }) => archiveProject(deps.db, caller, access.project.key, deps.bus),
  }),
]

function countBy(values: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const value of values) counts[value] = (counts[value] ?? 0) + 1
  return counts
}
