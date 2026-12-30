// Recording routes. They only read. The service checks permissions, not the routes.
import { CompareQuerySchema, RecordingListQuerySchema, RecordingQuerySchema } from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import { parse } from '../errors.js'
import {
  compare,
  exportRecording,
  getAbout,
  getContent,
  getEvents,
  getHistory,
  getInsights,
  getPatterns,
  listRecordings,
  writeSummary,
  type RecordingDeps,
} from './service.js'

type ProjectRoute = { Params: { key: string } }
type RunRoute = { Params: { key: string; id: string } }

const LIST = '/projects/:key/recordings'
const RUN = '/projects/:key/runs/:id'
const RECORDING = `${RUN}/recording`

export async function recordingRoutes(app: FastifyInstance, deps: RecordingDeps): Promise<void> {
  app.get<ProjectRoute>(LIST, (request) => {
    const query = parse(RecordingListQuerySchema, request.query)
    return listRecordings(deps, request.me!, request.params.key, query)
  })

  app.get<ProjectRoute>(`${LIST}/compare`, (request) => {
    const query = parse(CompareQuerySchema, request.query, 'Say which two runs, as a and b.')
    return compare(deps, request.me!, request.params.key, query)
  })

  app.get<ProjectRoute>(`${LIST}/patterns`, (request) => getPatterns(deps, request.me!, request.params.key))

  app.get<RunRoute>(RECORDING, (request) => {
    const query = parse(RecordingQuerySchema, request.query)
    return getEvents(deps, request.me!, request.params.key, request.params.id, query)
  })

  app.get<RunRoute>(`${RECORDING}/about`, (request) =>
    getAbout(deps, request.me!, request.params.key, request.params.id),
  )

  app.get<RunRoute>(`${RECORDING}/insights`, (request) =>
    getInsights(deps, request.me!, request.params.key, request.params.id),
  )

  app.post<RunRoute>(`${RECORDING}/summary`, { config: { limit: 'diagnosis' } }, (request) =>
    writeSummary(deps, request.me!, request.params.key, request.params.id),
  )

  app.get<{ Params: RunRoute['Params'] & { seq: string } }>(`${RECORDING}/events/:seq/content`, (request) =>
    getContent(deps, request.me!, request.params.key, request.params.id, request.params.seq),
  )

  app.get<RunRoute>(`${RECORDING}/export`, async (request, reply) => {
    const recording = await exportRecording(deps, request.me!, request.params.key, request.params.id)
    return reply
      .header('content-disposition', `attachment; filename="recording-${recording.run.id}.json"`)
      .send(recording)
  })

  app.get<RunRoute>(`${RUN}/history`, (request) => getHistory(deps, request.me!, request.params.key, request.params.id))
}
