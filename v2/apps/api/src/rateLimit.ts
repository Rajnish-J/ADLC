// How often a client may call the API. The counts are in memory: there is one API instance, and a restart forgets them.
import type { FastifyRequest, onRequestAsyncHookHandler } from 'fastify'
import { TooManyRequests } from './errors.js'

export interface Limit {
  /** The calls that may come at once. They are given back evenly over `seconds`. */
  max: number
  seconds: number
}

const MINUTE = 60

/** Per person, for the routes that name one in `config.limit`. What they cost is not in the database. */
export const ROUTE_LIMITS = {
  /** The AI provider answers, and is paid for it. */
  chat: { max: 30, seconds: 10 * MINUTE },
  /** The same for the coding agent, which asks again after each of its steps. */
  codingAgent: { max: 300, seconds: 10 * MINUTE },
  /** git copies a repository. */
  sync: { max: 10, seconds: 10 * MINUTE },
  /** Smaller work of git, GitHub or the catalog. */
  git: { max: 60, seconds: 10 * MINUTE },
  /** A run asks the AI provider at its quality gates. */
  runs: { max: 30, seconds: 10 * MINUTE },
  /** A batch of evidence is up to 2 MB of text to search for secrets and to store. */
  evidence: { max: 60, seconds: MINUTE },
  /** A test run has up to 2 MB of errors, and the AI provider may look for the cause of those that failed. */
  testRuns: { max: 60, seconds: 10 * MINUTE },
  /** The AI provider looks for the cause of a failure. */
  diagnosis: { max: 30, seconds: 10 * MINUTE },
  /** The AI provider makes a vector of the text. */
  memory: { max: 60, seconds: MINUTE },
  /** A search through the code of a project. The AI provider can make a vector of the task. */
  context: { max: 60, seconds: MINUTE },
} as const satisfies Record<string, Limit>

/** Per person, for all routes together. */
export const USER_LIMIT: Limit = { max: 600, seconds: MINUTE }

/** Per address, for requests that do not prove who sent them. */
export const FAILURE_LIMIT: Limit = { max: 30, seconds: MINUTE }

declare module 'fastify' {
  interface FastifyContextConfig {
    /** The limit of this route, on top of the one for all routes. */
    limit?: keyof typeof ROUTE_LIMITS
  }
}

/** Whole milliseconds, so that sums are exact, from a clock that nobody can set back. */
const uptime = () => Math.floor(performance.now())

/** Counts calls by key. It keeps one number for each key, and forgets a key that has all its calls back. */
export class RateLimiter {
  /** When a key has all its calls back. */
  private fullAt = new Map<string, number>()
  private readonly window: number
  /** How long it takes to get one call back. */
  private readonly step: number
  private sweepAt: number

  constructor(
    { max, seconds }: Limit,
    private readonly now: () => number = uptime,
  ) {
    this.window = seconds * 1000
    this.step = this.window / max
    this.sweepAt = now() + this.window
  }

  /** The milliseconds until the key may call again. 0 when it may now. */
  wait(key: string): number {
    const now = this.now()
    return Math.max(0, Math.max(this.fullAt.get(key) ?? 0, now) + this.step - this.window - now)
  }

  count(key: string): void {
    const now = this.now()
    this.sweep(now)
    const fullAt = Math.max(this.fullAt.get(key) ?? 0, now) + this.step
    // Calls that were under way together can be more than the limit. They do not make the wait longer.
    this.fullAt.set(key, Math.min(fullAt, now + this.window))
  }

  /** Counts a call, or throws a 429 when there were too many. */
  take(key: string): void {
    this.check(key)
    this.count(key)
  }

  /** Throws a 429 when there were too many calls. Counts nothing. */
  check(key: string): void {
    const wait = this.wait(key)
    if (wait > 0) throw new TooManyRequests(Math.ceil(wait / 1000))
  }

  /** How many keys are kept. */
  get size(): number {
    return this.fullAt.size
  }

  private sweep(now: number): void {
    if (now < this.sweepAt) return
    this.fullAt = new Map([...this.fullAt].filter(([, fullAt]) => fullAt > now))
    this.sweepAt = now + this.window
  }
}

/** An `onRequest` hook for after `requireUser`. It counts by person, so more tokens do not give more calls. */
export function limitUser(): onRequestAsyncHookHandler {
  const all = new RateLimiter(USER_LIMIT)
  const limiters = Object.fromEntries(
    Object.entries(ROUTE_LIMITS).map(([name, limit]) => [name, new RateLimiter(limit)]),
  ) as Record<keyof typeof ROUTE_LIMITS, RateLimiter>
  return async (request) => {
    const userId = request.me!.user.id
    all.take(userId)
    const { limit } = request.routeOptions.config
    if (limit) limiters[limit].take(userId)
  }
}

/**
 * What an address counts as. One customer usually has a whole IPv6 /64, so that is one key. IPv4 can come written as
 * IPv6.
 */
export function addressKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1]
  if (mapped) return mapped
  if (!ip.includes(':')) return ip
  const [start = '', end] = ip.split('::')
  const groups = start.split(':').filter(Boolean)
  if (end !== undefined) {
    const last = end.split(':').filter(Boolean)
    groups.push(...Array<string>(Math.max(0, 8 - groups.length - last.length)).fill('0'), ...last)
  }
  const network = groups.slice(0, 4).map((group) => group.toLowerCase().replace(/^0+(?=.)/, ''))
  return `${network.join(':')}::/64`
}

/** Limits requests that do not prove who sent them, by address. Those that do are never counted. */
export class FailureLimiter {
  private readonly limiter = new RateLimiter(FAILURE_LIMIT)

  /**
   * Throws a 429 when the address failed too often. Call it before the work, and what it returns after a failure: the
   * address is gone once the sender hangs up.
   */
  check({ ip }: Pick<FastifyRequest, 'ip'>): () => void {
    // Someone who hung up already has no address, whatever the type says.
    const key = addressKey((ip as string | undefined) ?? '')
    this.limiter.check(key)
    return () => this.limiter.count(key)
  }
}
