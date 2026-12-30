// The variables of a project on this computer. Their values are read here and stay here: what leaves this file is whether
// a name is set, a comparison of databases, and how fast one answers.
import { createHash } from 'node:crypto'
import { parseEnv } from 'node:util'
import type { EnvironmentDescription } from '@adlc/core/environment'
import type { WorkFolder } from '../runs/folder.js'
import { answersIn } from './computer.js'

const DATABASE_ANSWER_MS = 5_000

const PORTS: Record<string, number> = {
  'postgres:': 5432,
  'postgresql:': 5432,
  'mysql:': 3306,
  'mariadb:': 3306,
  'mongodb:': 27017,
  'redis:': 6379,
  'rediss:': 6379,
  'sqlserver:': 1433,
}

type Values = Pick<EnvironmentDescription, 'envFiles' | 'variables'>

export class LocalVariables {
  private constructor(private readonly values: ReadonlyMap<string, string>) {}

  /** A variable of this computer wins over the files, and a later file over an earlier one. An empty one is not set. */
  static async read(
    folder: WorkFolder,
    { envFiles, variables }: Values,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<LocalVariables> {
    const values = new Map<string, string>()
    for (const file of envFiles) {
      // One behind a link is not read, like every other file of a run.
      const text = await folder.read(file).catch(() => null)
      if (text === null) continue
      for (const [name, value] of Object.entries(parseEnv(text))) if (value) values.set(name, value)
    }
    for (const { name } of variables) if (env[name]) values.set(name, env[name])
    return new LocalVariables(values)
  }

  isSet(name: string): boolean {
    return this.values.has(name)
  }

  /**
   * How fast the database of a variable takes a connection. Nothing is sent to it. `unknown`: the address is of a kind
   * that cannot be tried this way.
   */
  async databaseAnswer(name: string): Promise<{ how: 'answers'; ms: number } | { how: 'silent' | 'unknown' }> {
    const place = placeOf(this.values.get(name))
    if (!place) return { how: 'unknown' }
    const ms = await answersIn(place.host, place.port, DATABASE_ANSWER_MS)
    return ms === null ? { how: 'silent' } : { how: 'answers', ms }
  }

  /** Stands for the databases of the project. Only compared on this computer, and never sent. */
  databaseKeys({ variables }: Values): string[] {
    const keys = variables
      .filter(({ database }) => database)
      .flatMap(({ name }) => {
        const place = placeOf(this.values.get(name))
        if (!place) return []
        // Two names of this computer mean one database.
        const host = /^(localhost|::1)$/i.test(place.host) ? '127.0.0.1' : place.host.toLowerCase()
        return createHash('sha256')
          .update(JSON.stringify([host, place.port, place.path]))
          .digest('hex')
      })
    return [...new Set(keys)]
  }
}

function placeOf(value: string | undefined): { host: string; port: number; path: string } | null {
  try {
    const { protocol, hostname, port, pathname } = new URL(value ?? '')
    const usual = PORTS[protocol]
    if (!usual || !hostname) return null
    return { host: hostname.replace(/^\[|\]$/g, ''), port: Number(port) || usual, path: pathname }
  } catch {
    return null
  }
}
