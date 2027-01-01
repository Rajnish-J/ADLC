// The state of CI and of the deployments of the linked repository, as GitHub has it (ADR 0014). It is only read.
import { z } from 'zod'

/** Why the platform cannot say something. An empty answer is none of these. */
export const DELIVERY_PROBLEMS = [
  'missing_rights',
  'not_found',
  'token_rejected',
  'rate_limited',
  'unreachable',
  'not_configured',
] as const
export const DeliveryProblemSchema = z.enum(DELIVERY_PROBLEMS)
export type DeliveryProblem = z.infer<typeof DeliveryProblemSchema>

/** `waiting`: a person has to approve it at GitHub. */
export const CI_STATES = ['running', 'waiting', 'passed', 'failed', 'cancelled', 'skipped'] as const
export const CiStateSchema = z.enum(CI_STATES)
export type CiState = z.infer<typeof CiStateSchema>

const sha = z.string().regex(/^[0-9a-f]{40,64}$/)
/** Of a run at GitHub. */
export const CiRunIdSchema = z.int().positive()

export const CiRunSchema = z.object({
  id: CiRunIdSchema,
  workflow: z.string(),
  /** What the commit or the pull request is called. */
  title: z.string(),
  branch: z.string().nullable(),
  sha,
  state: CiStateSchema,
  url: z.url(),
  startedAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  /** The GitHub account that caused it. */
  by: z.string().nullable(),
  /** The run of the platform that made the commit. Null for a commit that is not from one. */
  run: z
    .object({
      id: z.uuid(),
      workflowName: z.string(),
      /** Whether the caller may look for the cause. */
      canDebug: z.boolean(),
    })
    .nullable(),
})
export type CiRun = z.infer<typeof CiRunSchema>

export const CiSchema = z.object({
  problem: DeliveryProblemSchema.nullable(),
  /** Of the default branch, from the newest run of each of its workflows. Null when none ran, or with a problem. */
  state: CiStateSchema.nullable(),
  /** The newest run of each workflow on the default branch. */
  runs: z.array(CiRunSchema),
  /** The newest failed runs of the other branches. */
  failures: z.array(CiRunSchema),
})

/** `inactive`: something else took its place, or it was taken down. */
export const DEPLOYMENT_STATES = ['active', 'running', 'failed', 'inactive'] as const
export const DeploymentStateSchema = z.enum(DEPLOYMENT_STATES)
export type DeploymentState = z.infer<typeof DeploymentStateSchema>

export const DeploymentSchema = z.object({
  state: DeploymentStateSchema,
  sha,
  /** The branch or tag, as whoever deployed it named it. */
  ref: z.string(),
  /** When it got this state. */
  since: z.iso.datetime(),
  /** The GitHub account that deployed it. */
  by: z.string().nullable(),
  /** Where it runs, or its log. */
  url: z.url().nullable(),
})
export type Deployment = z.infer<typeof DeploymentSchema>

export const DeployedStorySchema = z.object({ key: z.string(), number: z.int().positive(), title: z.string() })

export const DeployedEnvironmentSchema = z.object({
  name: z.string(),
  /** What is deployed. Null when nothing is. */
  current: DeploymentSchema.nullable(),
  /** The newest attempt, when it is not what is deployed: it still runs, or it failed. */
  latest: DeploymentSchema.nullable(),
  /** Stories whose runs made one of the last commits in it. Null when the commits could not be read. */
  stories: z.array(DeployedStorySchema).nullable(),
})
export type DeployedEnvironment = z.infer<typeof DeployedEnvironmentSchema>

/** The answer of GET /projects/:key/delivery. */
export const DeliverySchema = z.object({
  /** Null when the project has none. Everything else is empty then. */
  repository: z
    .object({
      owner: z.string(),
      name: z.string(),
      /** Null before the first sync. */
      defaultBranch: z.string().nullable(),
      /** How the platform reads it. Null: like everybody, without an account. */
      connection: z.enum(['app_installation', 'pat']).nullable(),
    })
    .nullable(),
  /** When GitHub was asked. */
  checkedAt: z.iso.datetime(),
  ci: CiSchema,
  deployments: z.object({
    problem: DeliveryProblemSchema.nullable(),
    environments: z.array(DeployedEnvironmentSchema),
  }),
})
export type Delivery = z.infer<typeof DeliverySchema>

/** The answer of POST /projects/:key/delivery/ci-runs/:id/debug. */
export const CiDebugReceiptSchema = z.object({ sessionId: z.uuid() })
export type CiDebugReceipt = z.infer<typeof CiDebugReceiptSchema>

export type DeliveryPart = 'ci' | 'deployments' | 'pull_requests'
type Connection = NonNullable<Delivery['repository']>['connection']

/** What it is called, and the permission at GitHub. The app also opens and merges pull requests. */
const PARTS: Record<DeliveryPart, [string, string, string]> = {
  ci: ['CI runs', 'Actions', 'read-only'],
  deployments: ['deployments', 'Deployments', 'read-only'],
  pull_requests: ['pull requests', 'Pull requests', 'read and write'],
}

/** What is wrong, and what to do about it. */
export function explainDeliveryProblem(
  problem: DeliveryProblem,
  part: DeliveryPart,
  connection: Connection,
): { what: string; todo: string } {
  const [about, right, level] = PARTS[part]
  switch (problem) {
    case 'missing_rights':
      if (connection === 'app_installation') {
        const todo = `Give the GitHub App the repository permission "${right}: ${level}". The owner of the installation then accepts it at GitHub.`
        return { what: `The GitHub App may not read ${about}.`, todo }
      }
      if (connection === 'pat') {
        const todo = `An organization admin edits the token at GitHub and adds the repository permission "${right}: read-only".`
        return { what: `The token for GitHub may not read ${about}.`, todo }
      }
      return {
        what: `GitHub shows the ${about} of this repository only to people with an account.`,
        todo: 'Ask an organization admin to connect GitHub under Settings.',
      }
    case 'not_found':
      return connection === null
        ? {
            what: 'GitHub does not show this repository without an account. It can be private.',
            todo: 'Ask an organization admin to connect GitHub under Settings.',
          }
        : {
            what: `GitHub does not show the ${about} of this repository to the platform.`,
            todo: 'Check that the repository still has its name, and that the connection includes it.',
          }
    case 'token_rejected':
      return {
        what: 'GitHub does not accept the token of the connection any more.',
        todo: 'Ask an organization admin to connect GitHub again with a new token.',
      }
    case 'rate_limited':
      return {
        what: 'GitHub is limiting requests.',
        todo:
          connection === null
            ? 'Try again later. With a connection to GitHub the limit is much higher.'
            : 'Try again in some minutes.',
      }
    case 'unreachable':
      return { what: 'GitHub did not answer as expected.', todo: 'Try again in a minute.' }
    case 'not_configured':
      return {
        what: 'The platform cannot use its connection to GitHub.',
        todo: 'Ask whoever runs the platform to check REPO_CREDENTIAL_KEY and the settings of the GitHub App.',
      }
  }
}
