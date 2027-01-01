import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  canMove,
  ENVIRONMENT_FILE,
  isInRange,
  isVersionRange,
  parseEnvironment,
  portsIn,
  proposeEnvironment,
  PROPOSAL_FILES,
  startOrder,
  variablesIn,
  versionIn,
  withPorts,
} from './index.js'

const REPOSITORY = fileURLToPath(new URL('../../../../../', import.meta.url))

const FULL = `version: 1
tools:
  node: '>=22.13'
  uv:
packages:
  - manager: npm
    folder: ./app/
envFiles: [.env]
variables:
  DATABASE_URL:
    database: true
    help: Ask a colleague.
  SENTRY_DSN: { required: false }
  STRIPE_KEY:
env:
  API_URL: http://127.0.0.1:\${port.api}
services:
  api:
    command: npm run api -- --port \${port.api}
    folder: app
    port: 4000
    health: /health
    after: [db]
  web:
    command: npm run web
    port: 3000
    env:
      PORT: \${port.web}
  db:
    compose: { file: docker-compose.yml, service: postgres }
    port: 5432
commands:
  setup:
    - npm ci
    - command: npm run migrate
      folder: app
`

const problemsOf = (text: string) => parseEnvironment(text).problems
/** The one problem of a file. */
const problemOf = (text: string) => {
  const problems = problemsOf(text)
  expect(problems).toHaveLength(1)
  return problems[0]!
}

describe('a description', () => {
  it('is read with everything it can say', () => {
    const { description, problems } = parseEnvironment(FULL)
    expect(problems).toEqual([])
    expect(description).toMatchObject({
      tools: [
        { name: 'node', version: '>=22.13' },
        { name: 'uv', version: '*' },
      ],
      packages: [{ manager: 'npm', folder: 'app' }],
      envFiles: ['.env'],
      variables: [
        { name: 'DATABASE_URL', required: true, database: true, help: 'Ask a colleague.' },
        { name: 'SENTRY_DSN', required: false, database: false, help: null },
        { name: 'STRIPE_KEY', required: true, database: false, help: null },
      ],
      commands: {
        setup: [
          { command: 'npm ci', folder: '' },
          { command: 'npm run migrate', folder: 'app' },
        ],
        seed: [],
        cleanup: [],
      },
    })
    expect(description!.services.map(({ name, port, after }) => ({ name, port, after }))).toEqual([
      { name: 'api', port: 4000, after: ['db'] },
      { name: 'web', port: 3000, after: [] },
      { name: 'db', port: 5432, after: [] },
    ])
  })

  it('knows the commands that check a change, and has only the kinds that are described', () => {
    const { description } = parseEnvironment(
      'version: 1\ncommands:\n  test:\n    - npm test\n  typecheck:\n    - command: mypy .\n      folder: api\n',
    )
    expect(description!.commands).toEqual({
      setup: [],
      seed: [],
      cleanup: [],
      test: [{ command: 'npm test', folder: '' }],
      typecheck: [{ command: 'mypy .', folder: 'api' }],
    })
  })

  it('needs no more than its version', () => {
    expect(parseEnvironment('version: 1\n').description).toMatchObject({ services: [], variables: [] })
  })

  it.each([
    ['', 1, 'The file is empty'],
    ['version: 2\n', 1, 'newer than this ADLC knows'],
    ['tools: {}\n', 1, 'Begin with "version: 1"'],
    ['version: 1\nservice:\n  api: {}\n', 2, '"service" is not known here'],
    ['version: 1\nservices:\n  api:\n    command: x\n    prot: 1\n', 5, '"prot" is not known here'],
    ['version: 1\ntools:\n  node: 22\n  curl: 1\n', 4, 'The tool "curl" is not known'],
    ['version: 1\ntools:\n  node: latest\n', 3, 'The version of node is not understood'],
    ['version: 1\nservices:\n  api:\n    port: 1\n', 3, 'needs either a "command" or a "compose"'],
    ['version: 1\nservices:\n  api:\n    command: x\n    port: 0\n', 5, 'from 1 to 65535'],
    ['version: 1\nservices:\n  api:\n    command: x\n    folder: ../other\n', 5, 'must be inside the repository'],
    ['version: 1\nservices:\n  api:\n    command: x\n    health: https://evil.example/\n', 5, 'on this computer'],
    ['version: 1\nservices:\n  api:\n    command: x\n    health: /health\n', 5, 'Give the service a "port"'],
    ['version: 1\nservices:\n  api:\n    command: x\n    after:\n      - db\n', 6, '"db", which is not described'],
    ['version: 1\nenv:\n  A_URL: x${port.api}\n', 3, 'not described or has no port'],
    [
      'version: 1\nservices:\n  db: { compose: { file: c.yml, service: --privileged } }\n',
      3,
      'name of the compose file',
    ],
    ['version: 1\npackages:\n  - folder: a\n', 3, 'Give a "manager"'],
    ['version: 1\n  tools: {}\n', 2, 'not valid YAML'],
    ['version: 1\nversion: 1\n', 2, 'not valid YAML'],
  ])('that is wrong is refused with its line: %j', (text, line, message) => {
    const problem = problemOf(text)
    expect(problem.message).toContain(message)
    expect(problem.line).toBe(line)
  })

  it('names two services with one port', () => {
    const text = 'version: 1\nservices:\n  a: { command: x, port: 80 }\n  b: { command: y, port: 80 }\n'
    expect(problemOf(text)).toEqual({ line: 4, message: 'b and a have the same port.' })
  })

  it('names the services that wait for each other', () => {
    const service = (name: string, after: string) => `  ${name}:\n    command: x\n    after: [${after}]\n`
    const text = `version: 1\nservices:\n${service('web', 'api')}${service('api', 'db')}${service('db', 'api')}`
    expect(problemOf(text)).toEqual({
      line: 8,
      message: 'These services wait for each other: api -> db -> api. Remove one of them from "after".',
    })
    expect(problemOf(`version: 1\nservices:\n${service('api', 'api')}`).message).toBe('api waits for itself.')
  })

  it('is refused when it is too long', () => {
    expect(problemOf(`version: 1\n#${'x'.repeat(65 * 1024)}`).message).toContain('longer than 64 KB')
  })
})

describe('a value of a secret', () => {
  const SECRET = 'zq8Kw2Lx9Rt4Vb7N'

  it.each([
    [`version: 1\nvariables:\n  API_KEY: ${SECRET}\n`, 3, 'API_KEY has a value'],
    [`version: 1\nvariables:\n  API_KEY:\n    value: ${SECRET}\n`, 4, 'API_KEY has a value'],
    [`version: 1\nvariables:\n  API_KEY:\n    default: ${SECRET}\n`, 4, 'API_KEY has a value'],
    [`version: 1\nenv:\n  API_KEY: ${SECRET}\n`, 3, 'API_KEY sounds like a secret'],
    [`version: 1\nenv:\n  DB: postgres://me:${SECRET}@localhost/db\n`, 3, 'looks like a secret'],
    [`version: 1\nservices:\n  api:\n    command: API_KEY=${SECRET} npm start\n`, 4, 'looks like a secret'],
    [`version: 1\nservices:\n  api:\n    command: app --password ${SECRET}\n`, 4, 'looks like a secret'],
    [`version: 1\ncommands:\n  seed:\n    - load postgres://me:${SECRET}@db.host/x\n`, 4, 'looks like a secret'],
    [`version: 1\n# API_KEY="${SECRET}"\n`, 2, 'looks like a secret'],
  ])('is refused, explained and not repeated (%#)', (text, line, message) => {
    const problem = problemOf(text)
    expect(problem.message).toContain(message)
    expect(problem.line).toBe(line)
    expect(problem.message).not.toContain(SECRET)
  })

  it('may be named by a command', () => {
    const text = 'version: 1\nservices:\n  api:\n    command: app --password $DB_PASSWORD --token ${API_TOKEN}\n'
    expect(problemsOf(text)).toEqual([])
  })
})

describe('ports and order', () => {
  const services = parseEnvironment(FULL).description!.services

  it('fills in the ports, and leaves what it does not know', () => {
    expect(portsIn('${port.api} ${port.web}')).toEqual(['api', 'web'])
    expect(withPorts('http://x:${port.api}/${port.toString}', { api: 4010 })).toBe('http://x:4010/${port.toString}')
  })

  it('moves only a service that is told its port', () => {
    expect(services.filter(canMove).map(({ name }) => name)).toEqual(['api', 'web'])
  })

  it('starts a service after those it waits for', () => {
    expect(startOrder(services)!.map(({ name }) => name)).toEqual(['web', 'db', 'api'])
  })
})

describe('versions', () => {
  it.each([
    ['v24.1.0', '24.1.0'],
    ['Python 3.12.3', '3.12.3'],
    ['go version go1.24 linux/amd64', '1.24'],
    ['git version 2.43.0.windows.1', '2.43.0'],
    ['nothing', null],
  ])('are found in %s', (output, version) => {
    expect(versionIn(output)).toBe(version)
  })

  it.each([
    ['24.1.0', '^22.13.0 || >=24', true],
    ['23.0.0', '^22.13.0 || >=24', false],
    ['22.12.9', '>=22.13', false],
    ['3.12.3', '>=3.12,<4', true],
    ['4.0.0', '>= 3.12, < 4', false],
    ['22.5.0', '22', true],
    ['22.5.0', '22.x', true],
    ['1.2.9', '~1.2.3', true],
    ['1.3.0', '~1.2.3', false],
    ['0.3.0', '^0.2.1', false],
    ['3.13.0', '>3.12', true],
    ['3.12.9', '>3.12', false],
    ['3.12.9', '<=3.12', true],
    ['9.9.9', '*', true],
  ])('%s in %s: %s', (version, range, expected) => {
    expect(isInRange(version, range)).toBe(expected)
  })

  it.each(['latest', '', '>=', '1 ||', '~=3.12'])('does not understand %j', (range) => {
    expect(isVersionRange(range)).toBe(false)
  })
})

describe('a proposal', () => {
  it('is right for this repository', () => {
    const files = execFileSync('git', ['ls-files'], { cwd: REPOSITORY, encoding: 'utf8' })
      .split('\n')
      .filter((path) => PROPOSAL_FILES.includes(path.slice(path.lastIndexOf('/') + 1)))
      .map((path) => ({ path, content: readFileSync(`${REPOSITORY}${path}`, 'utf8') }))
    const { description, problems } = proposeEnvironment(files)
    expect(problems).toEqual([])
    expect(description!.tools.map(({ name }) => name)).toEqual(['node', 'python', 'uv'])
    expect(description!.packages).toEqual([
      { manager: 'npm', folder: 'v2' },
      { manager: 'uv', folder: 'v2/services/orchestrator' },
    ])
    expect(description!.envFiles).toEqual(['v2/.env'])
    const required = description!.variables.filter((one) => one.required).map(({ name }) => name)
    expect(required).toEqual([
      'DATABASE_URL',
      'ORCHESTRATOR_TOKEN',
      'NODE_ENV',
      'AUTH_MODE',
      'AUTH_SESSION_SECRET',
      'AUTH_SIGNING_KEY',
      'AUTH_JWKS',
    ])
    expect(description!.variables.filter(({ database }) => database).map(({ name }) => name)).toEqual(['DATABASE_URL'])
    expect(description!.services.map(({ command, folder, port }) => ({ command, folder, port }))).toEqual([
      { command: 'npm run dev:api', folder: 'v2', port: 4000 },
      { command: 'npm run dev:web', folder: 'v2', port: 3000 },
      { command: 'npm run dev:orchestrator', folder: 'v2', port: 4100 },
    ])
    // The file in the repository was made this way. It may be changed by hand, but has to name what is required.
    const saved = parseEnvironment(readFileSync(`${REPOSITORY}${ENVIRONMENT_FILE}`, 'utf8'))
    expect(saved.problems).toEqual([])
    expect(saved.description!.variables.map(({ name }) => name)).toEqual(expect.arrayContaining(required))
  })

  it('copies no value of an example file', () => {
    const { text } = proposeEnvironment([
      { path: '.env.example', content: 'STRIPE_KEY=sk_live_zq8Kw2Lx9Rt4Vb7Npq3\nDB=postgres://me:hunter22@db/x\n' },
    ])
    expect(text).toContain('STRIPE_KEY')
    expect(text).not.toMatch(/zq8Kw2|hunter22/)
  })

  it('gives a Next.js app a port that can change', () => {
    const { description } = proposeEnvironment([
      { path: 'package.json', content: '{"name":"@acme/shop","scripts":{"dev":"next dev"}}' },
      { path: 'pnpm-lock.yaml', content: '' },
    ])
    expect(description!.services).toMatchObject([
      { name: 'shop', command: 'pnpm run dev', port: 3000, env: { PORT: '${port.shop}' } },
    ])
    expect(canMove(description!.services[0]!)).toBe(true)
  })

  it('proposes containers only when they are allowed', () => {
    const files = [
      {
        path: 'docker-compose.yml',
        content:
          'services:\n  db: { image: postgres, ports: ["127.0.0.1:${PG:-5433}:5432"] }\n  app: { build: ., depends_on: [db] }\n',
      },
    ]
    expect(proposeEnvironment(files).description!.services).toEqual([])
    expect(proposeEnvironment(files, { containers: true }).description!.services).toMatchObject([
      { name: 'db', command: null, compose: { file: 'docker-compose.yml', service: 'db' }, port: 5433 },
    ])
  })

  it('stays a valid file when the project has nothing, or files that cannot be read', () => {
    expect(proposeEnvironment([]).problems).toEqual([])
    const broken = ['package.json', 'pyproject.toml', 'compose.yml', '.env.example'].map((path) => ({
      path,
      content: '{ : [',
    }))
    expect(proposeEnvironment(broken, { containers: true }).problems).toEqual([])
  })
})

it('reads from an example what is optional and what a variable is for', () => {
  const variables = variablesIn(
    '# --- Mail (optional) ---\n# The server.\nMAIL_HOST=\nMAIL_PORT=\n\n# --- Other ---\nPLAIN=1\n# Optional. For errors.\nSENTRY=\n',
  )
  expect(variables.map(({ name, required, help }) => [name, required, help])).toEqual([
    ['MAIL_HOST', false, 'The server.'],
    ['MAIL_PORT', false, 'The server.'],
    ['PLAIN', true, null],
    ['SENTRY', false, 'For errors.'],
  ])
})
