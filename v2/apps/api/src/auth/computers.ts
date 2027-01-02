// Signing VS Code in on a computer, without a token to copy (ADR 0006; #237). The person says yes in the web app and VS
// Code gets a code through a link. A code works once, for a few minutes, and only together with a secret that the window
// that asked never showed to anybody.
import { createHash, randomBytes } from 'node:crypto'
import {
  SIGN_IN_CODE_SECONDS,
  SignInComputerInputSchema,
  type AllowComputerInput,
  type SignedInComputer,
  type SignInComputerInput,
  type SignInMethod,
  type SignInPlace,
} from '@adlc/contracts'
import { and, eq, gt, isNull, lte, sql } from 'drizzle-orm'
import type { FastifyInstance } from 'fastify'
import type { Db } from '../db/client.js'
import { computerSignInCodes, users } from '../db/schema.js'
import { parse } from '../errors.js'
import type { FailureLimiter } from '../rateLimit.js'
import { hashToken, insertAccessToken } from './tokens.js'

/** As the window made it from its secret: the S256 method of PKCE. */
const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')

/** The code for a computer that the person allowed. */
export async function allowComputer(db: Db, userId: string, { name, challenge }: AllowComputerInput): Promise<string> {
  const code = randomBytes(32).toString('base64url')
  await db.delete(computerSignInCodes).where(lte(computerSignInCodes.expiresAt, sql`now()`))
  await db.insert(computerSignInCodes).values({
    codeHash: hashToken(code),
    userId,
    name,
    challenge,
    expiresAt: sql`now() + make_interval(secs => ${SIGN_IN_CODE_SECONDS})`,
  })
  return code
}

/** Null when the code is unknown, used or too old, or the secret is that of another window. Then nothing changes. */
function signInComputer(db: Db, { code, verifier }: SignInComputerInput): Promise<SignedInComputer | null> {
  return db.transaction(async (tx) => {
    // Deleted and read in one step, so that of two calls at once only one gets a token.
    const [allowed] = await tx
      .delete(computerSignInCodes)
      .where(
        and(
          eq(computerSignInCodes.codeHash, hashToken(code)),
          eq(computerSignInCodes.challenge, challengeOf(verifier)),
          gt(computerSignInCodes.expiresAt, sql`now()`),
        ),
      )
      .returning()
    if (!allowed) return null
    const [user] = await tx
      .select({ userId: users.id, orgId: users.orgId })
      .from(users)
      .where(and(eq(users.id, allowed.userId), isNull(users.deletedAt)))
    if (!user) return null
    // The session of the person said yes.
    const actor = { ...user, authMethod: 'session', client: 'extension' } as const
    return insertAccessToken(tx, actor, { kind: 'computer', name: allowed.name, expiresInDays: null })
  })
}

interface ComputerRouteOptions {
  db: Db
  /** The address of the web app. */
  issuer: string
  /** The ways to sign in to the web app that are configured. */
  signIn: SignInMethod[]
  failures: FailureLimiter
}

export async function computerRoutes(app: FastifyInstance, { db, issuer, signIn, failures }: ComputerRouteOptions) {
  /** Where the person says yes, and how they can sign in there. VS Code knows only the address of the API. */
  app.get('/sign-in', async (): Promise<SignInPlace> => ({ webUrl: issuer, signIn }))

  app.post('/sign-in/computer', async (request, reply) => {
    const countFailure = failures.check(request)
    const input = parse(SignInComputerInputSchema, request.body, 'The code is not complete.')
    const signedIn = await signInComputer(db, input)
    if (signedIn) return reply.code(201).header('cache-control', 'no-store').send(signedIn)
    countFailure()
    const message = 'This sign-in was used already, is too old, or belongs to another window. Sign in again in VS Code.'
    return reply.code(400).send({ error: 'invalid_code', message })
  })
}
