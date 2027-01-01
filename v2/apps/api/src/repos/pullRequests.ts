// Pull requests of the linked repository. The list is read like CI (delivery.ts), with a token that can read nothing else.
// Opening, looking at one before a merge, and merging are done as the person, so GitHub checks their own rights and the
// rules of the branch, and shows who did it (ADR 0009). Nothing is ever forced.
import {
  MergedPullRequestSchema,
  MergePullRequestInputSchema,
  OpenPullRequestInputSchema,
  PULL_REQUESTS_LISTED,
  PullRequestDetailSchema,
  PullRequestListSchema,
  PullRequestSchema,
  type CiState,
  type MergedPullRequest,
  type MergeMethod,
  type MergeState,
  type PullRequest,
  type PullRequestDetail,
  type PullRequestList,
} from '@adlc/contracts'
import { z } from 'zod'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess, type ProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { HttpError, parse } from '../errors.js'
import { auditEntry, type Caller } from '../projects/service.js'
import { connectionKind, repositoryToken } from './connections.js'
import { attempt, newestOfEach, overall, pathOf, RunsBody, stateOf, type DeliveryReader } from './delivery.js'
import { GitHubRefusal } from './github.js'
import type { RepoSyncRunner } from './jobs.js'
import { requireRepository } from './link.js'
import type { RepositoryRow } from './sync.js'
import { authorizationRequired, userAccessToken } from './userTokens.js'

/** GitHub's own words are shown, up to here. */
const REASON_MAX = 300

const Sha = z.string().regex(/^[0-9a-f]{40,64}$/)
const When = z.iso.datetime({ offset: true }).transform((text) => new Date(text).toISOString())
const Side = z.object({ ref: z.string(), sha: Sha, repo: z.object({ id: z.int() }).nullable() })
export const GitHubPullSchema = z.object({
  number: z.int().positive(),
  title: z.string(),
  html_url: z.url(),
  draft: z.boolean().default(false),
  head: Side,
  base: Side,
  user: z.object({ login: z.string() }).nullable(),
  updated_at: When,
})
export const GitHubPullDetailSchema = GitHubPullSchema.extend({
  state: z.string(),
  merged: z.boolean(),
  mergeable: z.boolean().nullable(),
  mergeable_state: z.string(),
  commits: z.int(),
  changed_files: z.int(),
  additions: z.int(),
  deletions: z.int(),
})
const MergeBody = z.object({ sha: Sha })

const present = (pull: z.infer<typeof GitHubPullSchema>): PullRequest =>
  PullRequestSchema.parse({
    number: pull.number,
    title: pull.title,
    url: pull.html_url,
    draft: pull.draft,
    head: pull.head.ref,
    sha: pull.head.sha,
    base: pull.base.ref,
    // Null when the fork was deleted.
    isFork: pull.head.repo?.id !== pull.base.repo?.id,
    by: pull.user?.login ?? null,
    updatedAt: pull.updated_at,
  })

const MERGE_STATES: Record<string, MergeState> = {
  clean: 'ready',
  has_hooks: 'ready',
  dirty: 'conflicts',
  blocked: 'blocked',
  unstable: 'unstable',
  behind: 'behind',
  draft: 'draft',
}

const presentDetail = (pull: z.infer<typeof GitHubPullDetailSchema>): PullRequestDetail =>
  PullRequestDetailSchema.parse({
    ...present(pull),
    state: pull.merged ? 'merged' : pull.state === 'open' ? 'open' : 'closed',
    merge: pull.draft
      ? 'draft'
      : pull.mergeable === false
        ? 'conflicts'
        : (MERGE_STATES[pull.mergeable_state] ?? 'unknown'),
    commits: pull.commits,
    files: pull.changed_files,
    additions: pull.additions,
    deletions: pull.deletions,
  })

// The list

/** The state of the newest runs on each commit. One call finds most of them. The others are only asked for with a token. */
async function checksOf(
  { deps }: DeliveryReader,
  repository: RepositoryRow,
  shas: string[],
): Promise<Map<string, CiState | null>> {
  const token = await repositoryToken(deps, repository, 'actions')
  const ask = async (query: string) =>
    (await deps.github.get(`${pathOf(repository)}/actions/runs?per_page=100${query}`, token, RunsBody)).workflow_runs
  const newest = await ask('')
  const states = await Promise.all(
    shas.map(async (sha) => {
      const known = newest.filter((run) => run.head_sha === sha)
      const found = known.length > 0 || token === null ? known : await ask(`&head_sha=${sha}`)
      return [sha, overall(newestOfEach(found).map(stateOf))] as const
    }),
  )
  return new Map(states)
}

async function askForList(reader: DeliveryReader, repository: RepositoryRow): Promise<PullRequestList> {
  const { deps } = reader
  const connection = await connectionKind(deps.db, repository)
  const { problem, found } = await attempt(
    async () => {
      const token = await repositoryToken(deps, repository, 'pull_requests')
      // One more than is shown tells whether there are more.
      const query = `state=open&sort=updated&direction=desc&per_page=${PULL_REQUESTS_LISTED + 1}`
      const found = await deps.github.get(`${pathOf(repository)}/pulls?${query}`, token, z.array(GitHubPullSchema))
      return { found }
    },
    { found: [] as z.infer<typeof GitHubPullSchema>[] },
  )
  const shown = found.slice(0, PULL_REQUESTS_LISTED).map(present)
  const checks =
    shown.length === 0
      ? { problem: null, states: null }
      : await attempt(
          async () => ({ states: await checksOf(reader, repository, [...new Set(shown.map(({ sha }) => sha))]) }),
          { states: null as Map<string, CiState | null> | null },
        )
  return PullRequestListSchema.parse({
    problem,
    connection,
    pullRequests: shown.map((pull) => ({ ...pull, checks: checks.states?.get(pull.sha) ?? null })),
    more: found.length > PULL_REQUESTS_LISTED,
    checksProblem: checks.problem,
    checkedAt: new Date(reader.now()).toISOString(),
  })
}

/** The open pull requests. What stops the platform from reading them is part of the answer. */
export async function listPullRequests(
  db: Db,
  reader: DeliveryReader | null,
  me: Caller['me'],
  key: string,
): Promise<PullRequestList> {
  const access = await loadProjectAccess(db, me, key)
  const repository = await requireRepository(db, access)
  if (!reader) {
    const checkedAt = new Date().toISOString()
    return {
      problem: 'not_configured',
      connection: null,
      pullRequests: [],
      more: false,
      checksProblem: null,
      checkedAt,
    }
  }
  return reader.keep('pulls', repository, () => askForList(reader, repository))
}

// As the person

const noAccess = () =>
  new HttpError(403, 'github_write_denied', 'GitHub does not let your account do this in this repository.')
const missingPermission = () =>
  new HttpError(
    409,
    'github_missing_rights',
    'The GitHub App may not work with pull requests here. Its owner gives it the repository permission "Pull requests: read and write". The owner of the installation then accepts that at GitHub, and checks that the app is installed on this repository.',
  )
const noSuchPull = () =>
  new HttpError(404, 'pull_request_not_found', 'There is no such pull request, or your GitHub account cannot see it.')

/** Calls GitHub with the token of the person. What is wrong with the token itself is explained here. */
async function asPerson<T>(sync: RepoSyncRunner, caller: Caller, work: (token: string) => Promise<T>): Promise<T> {
  const userId = caller.me.user.id
  const token = await userAccessToken(sync.deps, userId)
  try {
    return await work(token)
  } catch (error) {
    if (error instanceof HttpError && error.code === 'token_rejected') {
      // Taken back at GitHub. The next call asks for a new one, which then fails too and deletes what is stored.
      sync.deps.github.forgetUserToken(userId)
      throw authorizationRequired()
    }
    if (error instanceof HttpError && error.code === 'github_missing_rights') throw missingPermission()
    if (error instanceof HttpError && error.code === 'github_not_found') throw noAccess()
    if (error instanceof GitHubRefusal) {
      if (error.status === 403) {
        const text = error.reasons.join(' ')
        if (/not accessible by/i.test(text)) throw missingPermission()
        if (/SAML|SSO/i.test(text)) {
          throw new HttpError(
            403,
            'github_sso_required',
            'The organization wants you to sign in to it at GitHub first. Do that, then connect your account again.',
          )
        }
        throw noAccess()
      }
      if (error.status === 404) throw noAccess()
    }
    throw error
  }
}

async function open(sync: RepoSyncRunner, caller: Caller, key: string, permission: Parameters<typeof assertCan>[1]) {
  const access = await loadProjectAccess(sync.deps.db, caller.me, key)
  assertCan(access.actor, permission)
  return { access, repository: await requireRepository(sync.deps.db, access) }
}

const readPull = (sync: RepoSyncRunner, repository: RepositoryRow, token: string, number: number) =>
  sync.deps.github.get(`${pathOf(repository)}/pulls/${number}`, token, GitHubPullDetailSchema).catch((error) => {
    throw error instanceof HttpError && error.code === 'github_not_found' ? noSuchPull() : error
  })

/** One pull request as it is now, for the person who wants to merge it. */
export async function getPullRequest(
  sync: RepoSyncRunner,
  caller: Caller,
  key: string,
  number: number,
): Promise<PullRequestDetail> {
  const { repository } = await open(sync, caller, key, 'pull_request.merge')
  return asPerson(sync, caller, async (token) => presentDetail(await readPull(sync, repository, token, number)))
}

/** Writes down what was done at GitHub, and tells the open pages. */
async function done(
  sync: RepoSyncRunner,
  reader: DeliveryReader,
  caller: Caller,
  { project }: ProjectAccess,
  repository: RepositoryRow,
  action: 'pull_request.opened' | 'pull_request.merged',
  after: Record<string, unknown>,
): Promise<void> {
  reader.forget(repository.id)
  await sync.deps.db.transaction((tx) =>
    recordAudit(tx, auditEntry(caller, project, { action, targetType: 'repository', targetId: repository.id, after })),
  )
  sync.deps.bus?.publish({
    orgId: project.orgId,
    projectId: project.id,
    event: {
      type: 'repo.changed',
      projectKey: project.key,
      action: action.replace('.', '_'),
      actorId: caller.me.user.id,
    },
  })
}

const existing = (number: number, url: string) =>
  new HttpError(409, 'pull_request_exists', `This branch has an open pull request already: #${number}.`, {
    number,
    url,
  })

const refused = ({ reasons }: GitHubRefusal) =>
  new HttpError(
    422,
    'github_refused',
    `GitHub refused it: ${(reasons.at(-1) ?? 'it gave no reason').slice(0, REASON_MAX)}`,
  )

/** Why GitHub did not open it, with what to do. */
function whyNotOpened(error: GitHubRefusal, head: string, base: string): HttpError {
  const text = error.reasons.join('\n')
  if (/already exists/i.test(text)) {
    return new HttpError(409, 'pull_request_exists', 'This branch has an open pull request already.')
  }
  if (/no commits between/i.test(text)) {
    return new HttpError(
      409,
      'nothing_to_merge',
      `The branch ${head} has no commits that ${base} does not have. Commit and push your work first.`,
    )
  }
  if (/draft/i.test(text)) {
    return new HttpError(409, 'drafts_not_supported', 'This repository does not have drafts. Open it without a draft.')
  }
  const missing = error.fields.includes('head') ? head : error.fields.includes('base') ? base : null
  if (missing) {
    return new HttpError(
      409,
      'branch_not_found',
      `GitHub does not have the branch ${missing}. Push it first, or choose another one.`,
    )
  }
  return refused(error)
}

/** Opens a pull request from one branch of the repository into another. */
export async function openPullRequest(
  sync: RepoSyncRunner,
  reader: DeliveryReader,
  caller: Caller,
  key: string,
  data: unknown,
): Promise<PullRequest> {
  const input = parse(OpenPullRequestInputSchema, data, 'Give a title and two different branches.')
  const { access, repository } = await open(sync, caller, key, 'pull_request.open')
  const { head, base } = input
  const opened = await asPerson(sync, caller, async (token) => {
    const { github } = sync.deps
    // Also one into another branch: two pull requests for the same work only confuse.
    const query = new URLSearchParams({ state: 'open', head: `${repository.owner}:${head}`, per_page: '1' })
    const [known] = await github.get(`${pathOf(repository)}/pulls?${query}`, token, z.array(GitHubPullSchema))
    if (known?.head.ref === head) throw existing(known.number, known.html_url)
    try {
      return present(await github.change('POST', `${pathOf(repository)}/pulls`, token, input, GitHubPullSchema))
    } catch (error) {
      if (error instanceof GitHubRefusal && error.status === 422) throw whyNotOpened(error, head, base)
      throw error
    }
  })
  const { number, sha } = opened
  await done(sync, reader, caller, access, repository, 'pull_request.opened', { number, head, base, sha })
  return opened
}

const METHODS: Record<MergeMethod, string> = {
  merge: 'merge commits',
  squash: 'squashing',
  rebase: 'rebasing',
}
const moved = () =>
  new HttpError(
    409,
    'pull_request_moved',
    'The branch has other commits than the ones you saw, so nothing was merged. Look at the new ones and try again.',
  )
const conflicts = (base: string) =>
  new HttpError(
    409,
    'pull_request_conflicts',
    `It changes the same lines as ${base}. Bring ${base} into the branch, resolve the conflicts and push.`,
  )

/** Why GitHub did not merge it, with what to do. Its words are the only thing that tells the reasons apart. */
export function whyNotMerged(error: GitHubRefusal, method: MergeMethod, pull: PullRequestDetail): HttpError {
  const text = error.reasons.join('\n')
  const because = (code: string, message: string) => new HttpError(409, code, message)
  if (error.status === 409) return /conflict/i.test(text) ? conflicts(pull.base) : moved()
  if (/base branch was modified/i.test(text)) {
    return because('branch_moving', `The branch ${pull.base} just changed. Try again in a moment.`)
  }
  if (/merge queue/i.test(text)) {
    return because('merge_queue_required', `The branch ${pull.base} has a merge queue. Add it to the queue at GitHub.`)
  }
  if (/draft/i.test(text)) return isDraft()
  if (/review|approv/i.test(text)) {
    return because('review_required', `The branch ${pull.base} needs an approving review first. Ask for one at GitHub.`)
  }
  if (/status check|check run|required check|is (?:expected|failing|pending)/i.test(text)) {
    return because(
      'checks_required',
      `The branch ${pull.base} needs checks that have not passed. Wait for them, or fix what failed.`,
    )
  }
  if (/not allowed|not permitted|linear history|can't be rebased|cannot be rebased/i.test(text)) {
    return because(
      'merge_method_refused',
      `GitHub does not allow ${METHODS[method]} here. Choose another way to merge.`,
    )
  }
  if (/conflict/i.test(text) || pull.merge === 'conflicts') return conflicts(pull.base)
  if (/protect|rule|authorized|permission/i.test(text) || pull.merge === 'blocked') {
    return because(
      'branch_protected',
      `The rules of the branch ${pull.base} do not let you merge this. They are in the settings of the repository at GitHub.`,
    )
  }
  return refused(error)
}

const isDraft = () =>
  new HttpError(409, 'pull_request_draft', 'It is still a draft. Mark it as ready for review at GitHub first.')

/** Merges a pull request when its branch still has the commit that the person saw. */
export async function mergePullRequest(
  sync: RepoSyncRunner,
  reader: DeliveryReader,
  caller: Caller,
  key: string,
  number: number,
  data: unknown,
): Promise<MergedPullRequest> {
  const { method, sha } = parse(MergePullRequestInputSchema, data, 'Give the way to merge and the commit you saw.')
  const { access, repository } = await open(sync, caller, key, 'pull_request.merge')
  const merged = await asPerson(sync, caller, async (token) => {
    const pull = presentDetail(await readPull(sync, repository, token, number))
    if (pull.state !== 'open') {
      throw new HttpError(409, 'pull_request_closed', `This pull request is ${pull.state} already.`)
    }
    if (pull.sha !== sha) throw moved()
    if (pull.draft) throw isDraft()
    try {
      const path = `${pathOf(repository)}/pulls/${number}/merge`
      // GitHub compares the commit again at the moment of the merge.
      const answer = await sync.deps.github.change('PUT', path, token, { merge_method: method, sha }, MergeBody)
      return MergedPullRequestSchema.parse({ number, sha: answer.sha, base: pull.base, url: pull.url })
    } catch (error) {
      if (error instanceof GitHubRefusal && [405, 409, 422].includes(error.status)) {
        reader.forget(repository.id)
        throw whyNotMerged(error, method, pull)
      }
      throw error
    }
  })
  await done(sync, reader, caller, access, repository, 'pull_request.merged', {
    number,
    base: merged.base,
    sha: merged.sha,
    from: sha,
    method,
  })
  // So that the files of the target branch are new here too.
  await sync.enqueue(repository.id, 'commit', { requestedById: caller.me.user.id, client: caller.client })
  return merged
}
