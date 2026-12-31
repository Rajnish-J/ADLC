// The numbers of the Quality page. They only read. The service checks permissions, not the routes.
import {
  AgentVersionsQuerySchema,
  ScorecardQuerySchema,
  ScoredRunsQuerySchema,
  TrendQuerySchema,
} from '@adlc/contracts'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../db/client.js'
import { parse } from '../errors.js'
import { getAgentVersions, getScorecard, getScoredRuns, getTrend } from './service.js'

type ProjectRoute = { Params: { key: string } }

const SCORECARD = '/projects/:key/quality/scorecard'

export async function qualityRoutes(app: FastifyInstance, deps: { db: Db }): Promise<void> {
  app.get<ProjectRoute>(SCORECARD, (request) =>
    getScorecard(deps, request.me!, request.params.key, parse(ScorecardQuerySchema, request.query)),
  )

  app.get<ProjectRoute>(`${SCORECARD}/trend`, (request) =>
    getTrend(deps, request.me!, request.params.key, parse(TrendQuerySchema, request.query)),
  )

  app.get<ProjectRoute>(`${SCORECARD}/runs`, (request) =>
    getScoredRuns(deps, request.me!, request.params.key, parse(ScoredRunsQuerySchema, request.query)),
  )

  app.get<{ Params: { key: string; slug: string } }>(`${SCORECARD}/agents/:slug`, (request) => {
    const { key, slug } = request.params
    return getAgentVersions(deps, request.me!, key, slug, parse(AgentVersionsQuerySchema, request.query))
  })
}
