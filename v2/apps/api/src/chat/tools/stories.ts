// Stories and their tasks.
import {
  AssignStoryInputSchema,
  CreateTaskInputSchema,
  StoryStatusSchema,
  TransitionStoryInputSchema,
  UpdateStoryInputSchema,
  UpdateTaskInputSchema,
  type Story,
} from '@adlc/contracts'
import { z } from 'zod'
import {
  assignStory,
  getStory,
  listMyStories,
  listStories,
  transitionStory,
  updateStory,
} from '../../stories/service.js'
import { createTask, deleteTask, listTasks, updateTask } from '../../stories/tasks.js'
import { keyOf, projectField, readTool, writeTool } from './tool.js'

const MAX_LISTED_STORIES = 100
const number = z.int().positive().describe('The number of the story: 42 for DEMO-42.')
const task = z.int().positive().describe('The number of the task within the story.')

const brief = ({ key, title, status, priority, assignee, labels, isBlocked, dueDate, version }: Story) => ({
  key,
  title,
  status,
  priority,
  assignee: assignee && { id: assignee.id, name: assignee.displayName },
  labels,
  isBlocked,
  dueDate,
  version,
})

const listed = (stories: Story[]) => ({
  stories: stories.slice(0, MAX_LISTED_STORIES).map(brief),
  notShown: Math.max(stories.length - MAX_LISTED_STORIES, 0),
})

export const storyTools = [
  readTool({
    name: 'list_stories',
    label: 'List stories',
    description: 'Lists the stories of a project in board order, without their descriptions.',
    input: z.strictObject({
      ...projectField,
      status: StoryStatusSchema.optional(),
      text: z.string().trim().min(1).max(200).optional().describe('Only stories with this in the title or a label.'),
    }),
    run: async (context, { project, status, text }) => {
      const { stories } = await listStories(context.deps.db, context.caller.me, keyOf(context, project))
      const words = text?.toLowerCase()
      return listed(
        stories.filter(
          (story) =>
            (!status || story.status === status) &&
            (!words || [story.title, ...story.labels].some((value) => value.toLowerCase().includes(words))),
        ),
      )
    },
  }),
  readTool({
    name: 'my_stories',
    label: 'List my stories',
    description: 'Lists the stories assigned to the person, in every project.',
    input: z.strictObject({}),
    run: async ({ deps, caller }) => listed((await listMyStories(deps.db, caller.me)).stories),
  }),
  readTool({
    name: 'get_story',
    label: 'Look up a story',
    description: 'Gives a story with its description, acceptance criteria, linked issues, tasks and versions.',
    input: z.strictObject({ ...projectField, number }),
    run: async (context, { project, number }) => {
      const { db } = context.deps
      const key = keyOf(context, project)
      const { story, links } = await getStory(db, context.caller.me, key, String(number))
      const { tasks } = await listTasks(db, context.caller.me, key, String(number))
      return { story, links, tasks }
    },
  }),
  writeTool({
    name: 'update_story',
    label: 'Change a story',
    permission: 'story.edit',
    description:
      'Changes the details of a story. Get the story first, and send its version and only what changes. Its status changes with transition_story.',
    input: z.strictObject({ number, changes: UpdateStoryInputSchema }),
    run: ({ deps, caller, access }, { number, changes }) =>
      updateStory(deps.db, caller, access.project.key, String(number), changes, deps.bus),
  }),
  writeTool({
    name: 'transition_story',
    label: 'Move a story',
    permission: 'story.transition',
    description:
      'Moves a story to its next or previous status: draft, ready, in_progress, in_review, done. Send the version you looked up.',
    input: TransitionStoryInputSchema.extend({ number }),
    run: ({ deps, caller, access }, { number, ...input }) =>
      transitionStory(deps.db, caller, access.project.key, String(number), input, deps.bus),
  }),
  writeTool({
    name: 'assign_story',
    label: 'Assign a story',
    permission: 'story.assign',
    description: 'Assigns a story to a member of the project, or to nobody with null. Send the version you looked up.',
    input: AssignStoryInputSchema.extend({ number }),
    run: ({ deps, caller, access }, { number, ...input }) =>
      assignStory(deps.db, caller, access.project.key, String(number), input, deps.bus),
  }),
  writeTool({
    name: 'add_task',
    label: 'Add a task',
    permission: 'story.edit',
    description: 'Adds a task to a story that already exists.',
    input: CreateTaskInputSchema.extend({ number }),
    run: ({ deps, caller, access }, { number, ...input }) =>
      createTask(deps.db, caller, access.project.key, String(number), input, deps.bus),
  }),
  writeTool({
    name: 'update_task',
    label: 'Change a task',
    permission: 'story.edit',
    description: 'Changes a task of a story. Send the version you looked up and only what changes.',
    input: UpdateTaskInputSchema.extend({ number, task }),
    run: ({ deps, caller, access }, { number, task, ...input }) =>
      updateTask(deps.db, caller, access.project.key, String(number), String(task), input, deps.bus),
  }),
  writeTool({
    name: 'delete_task',
    label: 'Delete a task',
    permission: 'story.edit',
    description: 'Deletes a task of a story for good.',
    input: z.strictObject({ number, task }),
    run: async ({ deps, caller, access }, { number, task }) => {
      await deleteTask(deps.db, caller, access.project.key, String(number), String(task), deps.bus)
      return { deleted: task }
    },
  }),
]
