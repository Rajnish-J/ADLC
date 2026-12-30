// Benchmark routes. The services check permissions, not the routes.
import {
  AddBenchmarkTaskInputSchema,
  ArchiveBenchmarkTaskInputSchema,
  CreateBenchmarkInputSchema,
  FinishBenchmarkTryInputSchema,
  StartBenchmarkTryInputSchema,
  UpdateBenchmarkTaskInputSchema,
} from '@adlc/contracts'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { notFound, parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import {
  createBenchmark,
  finishTry,
  getBenchmark,
  listBenchmarks,
  setRunning,
  repeatTry,
  skipTry,
  startTry,
  type BenchmarkDeps,
} from './benchmarks.js'
import { addTask, archiveTask, listTasks, updateTask } from './benchmarkTasks.js'

type ProjectRoute = { Params: { key: string } }
type IdRoute = { Params: { key: string; id: string } }
type TryRoute = { Params: { key: string; id: string; tryId: string } }

const callerOf = ({ me, authMethod, auditClient }: FastifyRequest): Caller => ({
  me: me!,
  authMethod: authMethod!,
  client: auditClient!,
})

/** Anything but a uuid would make the database fail. */
function idOf(text: string, what: string): string {
  const id = z.uuid().safeParse(text)
  if (!id.success) throw notFound(`There is no such ${what}.`)
  return id.data
}

const TASKS = '/projects/:key/quality/tasks'
const BENCHMARKS = '/projects/:key/quality/benchmarks'
const TRY = `${BENCHMARKS}/:id/tries/:tryId`

export async function benchmarkRoutes(app: FastifyInstance, deps: BenchmarkDeps): Promise<void> {
  const { db } = deps

  app.get<ProjectRoute>(TASKS, (request) => listTasks(db, request.me!, request.params.key))
  app.post<ProjectRoute>(TASKS, async (request, reply) => {
    const input = parse(AddBenchmarkTaskInputSchema, request.body, 'Send the task, and what its check found.')
    return reply.code(201).send(await addTask(db, callerOf(request), request.params.key, input))
  })
  app.put<IdRoute>(`${TASKS}/:id`, (request) => {
    const input = parse(UpdateBenchmarkTaskInputSchema, request.body, 'Send the task, its version and its check.')
    return updateTask(db, callerOf(request), request.params.key, idOf(request.params.id, 'task'), input)
  })
  app.post<IdRoute>(`${TASKS}/:id/archive`, (request) => {
    const { archived } = parse(ArchiveBenchmarkTaskInputSchema, request.body)
    return archiveTask(db, callerOf(request), request.params.key, idOf(request.params.id, 'task'), archived)
  })

  app.get<ProjectRoute>(BENCHMARKS, (request) => listBenchmarks(db, request.me!, request.params.key))
  app.post<ProjectRoute>(BENCHMARKS, async (request, reply) => {
    const input = parse(CreateBenchmarkInputSchema, request.body, 'Name the tasks, the setups and how many tries.')
    return reply.code(201).send(await createBenchmark(deps, callerOf(request), request.params.key, input))
  })
  app.get<IdRoute>(`${BENCHMARKS}/:id`, (request) =>
    getBenchmark(db, request.me!, request.params.key, idOf(request.params.id, 'benchmark')),
  )
  app.post<IdRoute>(`${BENCHMARKS}/:id/start`, (request) =>
    setRunning(deps, callerOf(request), request.params.key, idOf(request.params.id, 'benchmark'), true),
  )
  app.post<IdRoute>(`${BENCHMARKS}/:id/stop`, (request) =>
    setRunning(deps, callerOf(request), request.params.key, idOf(request.params.id, 'benchmark'), false),
  )

  const idsOf = ({ params }: FastifyRequest<TryRoute>) =>
    [params.key, idOf(params.id, 'benchmark'), idOf(params.tryId, 'try')] as const
  app.post<TryRoute>(`${TRY}/start`, { config: { limit: 'runs' } }, (request) => {
    const { clientId } = parse(StartBenchmarkTryInputSchema, request.body)
    return startTry(deps, callerOf(request), ...idsOf(request), clientId)
  })
  // The AI provider may be asked for its opinion.
  app.post<TryRoute>(`${TRY}/finish`, { config: { limit: 'runs' } }, (request) => {
    const input = parse(FinishBenchmarkTryInputSchema, request.body, 'Say what the checks of the task said.')
    return finishTry(deps, callerOf(request), ...idsOf(request), input)
  })
  app.post<TryRoute>(`${TRY}/skip`, (request) => skipTry(deps, callerOf(request), ...idsOf(request)))
  app.post<TryRoute>(`${TRY}/again`, (request) => repeatTry(deps, callerOf(request), ...idsOf(request)))
}
