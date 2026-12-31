// Story, task, issue link and board routes. The services check permissions, not the routes.
import {
  AddIssueLinkInputSchema,
  AssignStoryInputSchema,
  CreateStoryInputSchema,
  CreateTaskInputSchema,
  MoveStoryInputSchema,
  RemoveIssueLinkQuerySchema,
  StoryActivityQuerySchema,
  TransitionStoryInputSchema,
  UpdateBoardInputSchema,
  UpdateStoryInputSchema,
  UpdateTaskInputSchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { RouteOptions } from '../app.js'
import { parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { listActivity } from './activity.js'
import { getBoard, updateBoard } from './board.js'
import { addIssueLink, removeIssueLink } from './links.js'
import {
  assignStory,
  createStory,
  getStory,
  listMyStories,
  listStories,
  moveStory,
  pickUpStory,
  transitionStory,
  updateStory,
} from './service.js'
import { createTask, deleteTask, listMyTasks, listTasks, updateTask } from './tasks.js'

type ProjectRoute = { Params: { key: string } }
type StoryRoute = { Params: { key: string; number: string } }
type TaskRoute = { Params: { key: string; number: string; task: string } }

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

const STORIES = '/projects/:key/stories'
const STORY = `${STORIES}/:number`

export async function storyRoutes(app: FastifyInstance, { db, bus }: RouteOptions): Promise<void> {
  app.get('/me/stories', (request) => listMyStories(db, request.me!))

  app.get('/me/tasks', (request) => listMyTasks(db, request.me!))

  app.get<ProjectRoute>(STORIES, (request) => listStories(db, request.me!, request.params.key))

  app.post<ProjectRoute>(STORIES, async (request, reply) => {
    const input = parse(CreateStoryInputSchema, request.body, 'Give the story a title, and valid details.')
    return reply.code(201).send(await createStory(db, callerOf(request), request.params.key, input, bus))
  })

  app.get<StoryRoute>(STORY, (request) => getStory(db, request.me!, request.params.key, request.params.number))

  app.patch<StoryRoute>(STORY, (request) => {
    const input = parse(UpdateStoryInputSchema, request.body, 'Give the version you edited, and valid details.')
    const { key, number } = request.params
    return updateStory(db, callerOf(request), key, number, input, bus)
  })

  app.post<StoryRoute>(`${STORY}/transition`, (request) => {
    const input = parse(TransitionStoryInputSchema, request.body, 'Give the version and the new status.')
    const { key, number } = request.params
    return transitionStory(db, callerOf(request), key, number, input, bus)
  })

  app.post<StoryRoute>(`${STORY}/assign`, (request) => {
    const input = parse(AssignStoryInputSchema, request.body, 'Give the version and who to assign, or null.')
    const { key, number } = request.params
    return assignStory(db, callerOf(request), key, number, input, bus)
  })

  app.post<StoryRoute>(`${STORY}/pickup`, (request) =>
    pickUpStory(db, callerOf(request), request.params.key, request.params.number, bus),
  )

  app.post<StoryRoute>(`${STORY}/move`, (request) => {
    const input = parse(MoveStoryInputSchema, request.body, 'Say which column the story goes to.')
    const { key, number } = request.params
    return moveStory(db, callerOf(request), key, number, input, bus)
  })

  app.get<StoryRoute>(`${STORY}/activity`, (request) => {
    const query = parse(StoryActivityQuerySchema, request.query)
    return listActivity(db, request.me!, request.params.key, request.params.number, query)
  })

  app.post<StoryRoute>(`${STORY}/links`, async (request, reply) => {
    const input = parse(AddIssueLinkInputSchema, request.body, 'Give the issue and its address.')
    const { key, number } = request.params
    return reply.code(201).send(await addIssueLink(db, callerOf(request), key, number, input, bus))
  })

  app.delete<StoryRoute>(`${STORY}/links`, async (request, reply) => {
    const query = parse(RemoveIssueLinkQuerySchema, request.query, 'Say which issue to unlink.')
    await removeIssueLink(db, callerOf(request), request.params.key, request.params.number, query, bus)
    return reply.code(204).send()
  })

  app.get<StoryRoute>(`${STORY}/tasks`, (request) =>
    listTasks(db, request.me!, request.params.key, request.params.number),
  )

  app.post<StoryRoute>(`${STORY}/tasks`, async (request, reply) => {
    const input = parse(CreateTaskInputSchema, request.body, 'Give the task a title, and valid details.')
    const { key, number } = request.params
    return reply.code(201).send(await createTask(db, callerOf(request), key, number, input, bus))
  })

  app.patch<TaskRoute>(`${STORY}/tasks/:task`, (request) => {
    const input = parse(UpdateTaskInputSchema, request.body, 'Give the version you edited, and valid details.')
    const { key, number, task } = request.params
    return updateTask(db, callerOf(request), key, number, task, input, bus)
  })

  app.delete<TaskRoute>(`${STORY}/tasks/:task`, async (request, reply) => {
    const { key, number, task } = request.params
    await deleteTask(db, callerOf(request), key, number, task, bus)
    return reply.code(204).send()
  })

  app.get<ProjectRoute>('/projects/:key/board', (request) => getBoard(db, request.me!, request.params.key))

  app.patch<ProjectRoute>('/projects/:key/board', (request) => {
    const input = parse(UpdateBoardInputSchema, request.body, 'Give the board a name or valid columns.')
    return updateBoard(db, callerOf(request), request.params.key, input, bus)
  })
}
