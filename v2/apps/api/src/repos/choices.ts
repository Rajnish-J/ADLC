// The repositories to choose from when one is linked: what a connection of the organization reaches and the person can
// reach too. GitHub decides both. It has no search for this, so everything is asked for once and searched here.
import {
  BRANCH_CHOICES,
  BranchChoicesQuerySchema,
  REPOSITORY_CHOICES_PAGE,
  RepositoryChoicesQuerySchema,
  type BranchChoices,
  type DeliveryProblem,
  type RepositoryChoice,
  type RepositoryChoices,
  type RepositorySource,
} from '@adlc/contracts'
import { z } from 'zod'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import { hashToken } from '../auth/tokens.js'
import { HttpError, notFound, parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { connectionToken, usableConnections, type ConnectionRow, type ProviderDeps } from './connections.js'
import { attempt, pathOf } from './delivery.js'
import { isPersonalToken } from './github.js'
import { asOwner, userAccessToken, type UserTokenDeps } from './userTokens.js'

const PER_PAGE = 100
/** 10,000 repositories. */
const PAGES_ASKED = 100
const AT_ONCE = 5
const KEPT_MS = 60_000
const PEOPLE_KEPT = 50

export const GitHubRepositorySchema = z.object({
  name: z.string(),
  owner: z.object({ login: z.string() }),
  private: z.boolean(),
  default_branch: z.string(),
  pushed_at: z.iso
    .datetime({ offset: true })
    .transform((text) => new Date(text).toISOString())
    .nullish(),
})
type GitHubRepository = z.infer<typeof GitHubRepositorySchema>
const InstallationBody = z.object({ repositories: z.array(GitHubRepositorySchema) })
const LoginBody = z.object({ login: z.string() })
const BranchesBody = z.array(z.object({ name: z.string() }))

type Deps = ProviderDeps & UserTokenDeps

interface Found {
  repositories: GitHubRepository[]
  cut: boolean
}
interface Reach {
  repositories: RepositoryChoice[]
  cut: boolean
  sources: RepositorySource[]
}

const nameOf = ({ owner, name }: GitHubRepository) => `${owner.login}/${name}`.toLowerCase()

/** All pages of a list. */
async function allOf(page: (query: string) => Promise<GitHubRepository[]>): Promise<Found> {
  const found = new Map<string, GitHubRepository>()
  let next = 1
  while (next <= PAGES_ASKED) {
    // Most people have one page, so the first is asked for alone.
    const numbers = Array.from({ length: next === 1 ? 1 : AT_ONCE }, (_, i) => next + i).filter((n) => n <= PAGES_ASKED)
    const pages = await Promise.all(numbers.map((n) => page(`per_page=${PER_PAGE}&page=${n}`)))
    for (const one of pages.flat()) found.set(nameOf(one), one)
    if (pages.some(({ length }) => length < PER_PAGE)) return { repositories: [...found.values()], cut: false }
    next += numbers.length
  }
  return { repositories: [...found.values()], cut: true }
}

/** Reads what people can link. What GitHub said to a person is kept for a minute, for them alone. */
export class RepositoryChooser {
  private readonly kept = new Map<string, { until: number; answer: Promise<Reach> }>()

  constructor(
    private readonly deps: Deps,
    private readonly now: () => number = Date.now,
  ) {}

  /** A page of the repositories that match. */
  async list(caller: Caller, key: string, query: unknown): Promise<RepositoryChoices> {
    const { search, page } = parse(RepositoryChoicesQuerySchema, query)
    await this.assertMayLink(caller, key)
    const { repositories, cut, sources } = await this.reach(caller).catch((error) => {
      if (!(error instanceof HttpError) || error.code !== 'github_authorization_required') throw error
      throw new HttpError(
        error.statusCode,
        error.code,
        'Connect your GitHub account to choose from your repositories. An address works without it.',
      )
    })
    const parts = search.toLowerCase().split(/\s+/)
    const matching = repositories.filter(({ owner, name }) => {
      const text = `${owner}/${name}`.toLowerCase()
      return parts.every((part) => text.includes(part))
    })
    const from = (page - 1) * REPOSITORY_CHOICES_PAGE
    return {
      repositories: matching.slice(from, from + REPOSITORY_CHOICES_PAGE),
      total: matching.length,
      cut,
      sources,
    }
  }

  /** The branches of one repository of that list. Of any other, it does not even say whether it exists. */
  async branches(caller: Caller, key: string, query: unknown): Promise<BranchChoices> {
    const wanted = parse(BranchChoicesQuerySchema, query)
    await this.assertMayLink(caller, key)
    const { repositories } = await this.reach(caller)
    const chosen = repositories.find(
      ({ owner, name }) =>
        owner.toLowerCase() === wanted.owner.toLowerCase() && name.toLowerCase() === wanted.name.toLowerCase(),
    )
    const connections = chosen ? await usableConnections(this.deps.db, caller.me.organization.id) : []
    const connection = connections.find(({ id }) => id === chosen?.connectionId)
    if (!chosen || !connection) throw notFound('There is no such repository in the list.')
    const found = await this.deps.github.get(
      `${pathOf(chosen)}/branches?per_page=${BRANCH_CHOICES}`,
      await connectionToken(this.deps, connection),
      BranchesBody,
    )
    return { names: found.map(({ name }) => name), more: found.length === BRANCH_CHOICES }
  }

  private async assertMayLink(caller: Caller, key: string): Promise<void> {
    const { actor } = await loadProjectAccess(this.deps.db, caller.me, key)
    assertCan(actor, 'repo.manage')
  }

  private async reach(caller: Caller): Promise<Reach> {
    const connections = await usableConnections(this.deps.db, caller.me.organization.id)
    if (connections.length === 0) return { repositories: [], cut: false, sources: [] }
    const userId = caller.me.user.id
    // Before anything that is kept: somebody who took their account away gets nothing more.
    const token = await userAccessToken(this.deps, userId)
    // Another token can reach other repositories.
    const key = JSON.stringify([userId, hashToken(token), connections.map(({ id }) => id)])
    const known = this.kept.get(key)
    if (known && known.until > this.now()) return known.answer
    const answer = this.ask(userId, token, connections)
    // The newest is last, and the oldest goes.
    this.kept.delete(`${key}`)
    this.kept.set(key, { until: this.now() + KEPT_MS, answer })
    if (this.kept.size > PEOPLE_KEPT) this.kept.delete([...this.kept.keys()][0]!)
    const forget = () => {
      if (this.kept.get(key)?.answer === answer) this.kept.delete(`${key}`)
    }
    // Somebody who was just let in should not have to wait.
    answer.then(({ sources }) => sources.some(({ problem }) => problem) && forget(), forget)
    return answer
  }

  private async ask(userId: string, token: string, connections: ConnectionRow[]): Promise<Reach> {
    const { github } = this.deps
    /** What the person reaches by themselves. Only asked for when a token of somebody else has private ones. */
    let own: Promise<Set<string>> | undefined
    const ofPerson = () =>
      (own ??= asOwner(github, userId, () =>
        allOf((query) => github.get(`/user/repos?${query}`, token, z.array(GitHubRepositorySchema))),
      ).then(({ repositories }) => new Set(repositories.map(nameOf))))
    const { login } = await asOwner(github, userId, () => github.get('/user', token, LoginBody))

    const all = await Promise.all(
      connections.map(async (connection) => {
        const { id, kind, owner, account } = connection
        const nothing = { found: [] as GitHubRepository[], cut: false, hidden: false, notReached: false }
        const work = async () => {
          /** Without the private ones that the person does not reach. */
          const forPerson = async (all: GitHubRepository[], cut: boolean, isTheirs: boolean) => {
            const reached = isTheirs || all.every((one) => !one.private) ? null : await ofPerson()
            const found = reached ? all.filter((one) => !one.private || reached.has(nameOf(one))) : all
            return { found, cut, hidden: found.length < all.length, notReached: found.length === 0 }
          }
          if (kind === 'app_installation' && isPersonalToken(token)) {
            // GitHub does not show a personal token what an app is installed for, so the app is asked, and then the person.
            const secret = await connectionToken(this.deps, connection)
            const { repositories, cut } = await allOf(
              async (query) =>
                (await github.get(`/installation/repositories?${query}`, secret, InstallationBody)).repositories,
            )
            return forPerson(repositories, cut, false)
          }
          if (kind === 'app_installation') {
            const path = `/user/installations/${connection.installationId}/repositories`
            // GitHub's own list of what the person and the installation both reach.
            const { repositories, cut } = await asOwner(github, userId, () =>
              allOf(async (query) => (await github.get(`${path}?${query}`, token, InstallationBody)).repositories),
            )
            return { ...nothing, found: repositories, cut, notReached: repositories.length === 0 }
          }
          const secret = await connectionToken(this.deps, connection)
          const { repositories, cut } = await allOf((query) =>
            github.get(`/user/repos?${query}`, secret, z.array(GitHubRepositorySchema)),
          )
          const ofOwner = repositories.filter((one) => one.owner.login.toLowerCase() === owner.toLowerCase())
          // A token never reaches more than its own account does. Of somebody else's, the person has to reach it too.
          return forPerson(ofOwner, cut, account?.toLowerCase() === login.toLowerCase())
        }
        const { found, cut, hidden, notReached, problem } = await attempt(work, nothing)
        // For an installation that the person cannot see, GitHub says that it is not there, or that it is forbidden.
        const isPerson =
          notReached || (kind === 'app_installation' && ['not_found', 'missing_rights'].includes(problem ?? ''))
        const source: RepositorySource = {
          owner,
          kind,
          problem: isPerson ? 'person' : (problem as DeliveryProblem | null),
          partial: kind === 'pat' || hidden || connection.repositorySelection === 'selected',
          manageUrl: kind === 'pat' ? null : settingsOf(connection),
        }
        return { source, cut, repositories: found.map((one) => present(one, id)) }
      }),
    )
    // An installation comes before a token, so that one counts when both reach the same.
    const byName = new Map<string, RepositoryChoice>()
    for (const one of all.flatMap(({ repositories }) => repositories)) {
      const name = `${one.owner}/${one.name}`.toLowerCase()
      if (!byName.has(name)) byName.set(name, one)
    }
    return {
      repositories: [...byName.values()].sort(
        (a, b) =>
          (b.changedAt ?? '').localeCompare(a.changedAt ?? '') ||
          `${a.owner}/${a.name}`.localeCompare(`${b.owner}/${b.name}`),
      ),
      cut: all.some(({ cut }) => cut),
      sources: all.map(({ source }) => source),
    }
  }
}

const present = (one: GitHubRepository, connectionId: string): RepositoryChoice => ({
  owner: one.owner.login,
  name: one.name,
  private: one.private,
  defaultBranch: one.default_branch,
  changedAt: one.pushed_at ?? null,
  connectionId,
})

/** The page at GitHub where the owner chooses which repositories the app may reach. */
const settingsOf = ({ owner, accountType, installationId }: ConnectionRow) =>
  `https://github.com/${accountType === 'organization' ? `organizations/${owner}/` : ''}settings/installations/${installationId}`
