import type {
  CheckItem,
  CiRun,
  Computer,
  Delivery,
  DeployedEnvironment,
  EnvironmentCheck,
  MyComputers,
  ProjectEnvironment,
  RunEnvironment,
} from '@adlc/contracts'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { EnvironmentWait } from '../workflow/runs/[runId]/EnvironmentWait.tsx'
import { ComputersPart, RunningPart } from './ComputersPart.tsx'
import { DeliveryParts } from './DeliveryParts.tsx'
import { sortItems, whyNoDebug } from './environments.ts'
import { NeedsPart } from './NeedsPart.tsx'
import { SettingsPart } from './SettingsPart.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

const html = (element: ReactElement) => renderToStaticMarkup(element)
const AT = '2026-12-22T09:00:00.000Z'
const SHA = 'ab12cd34'.repeat(5)
const RUN = '00000000-0000-4000-8000-000000000001'

const item = (values: Partial<CheckItem> = {}): CheckItem => ({
  kind: 'variable',
  name: 'SHOP_KEY',
  status: 'missing',
  detail: 'Not set',
  fix: 'Add it to .env.',
  ...values,
})
const fine = item({ name: 'node', kind: 'tool', status: 'ok', fix: null })
const check = (items: CheckItem[], passed = false): EnvironmentCheck => ({
  id: 'k1',
  computerId: 'c1',
  runId: null,
  folderName: 'shop',
  passed,
  items,
  checkedAt: AT,
})
const computer = (values: Partial<Computer> = {}): Computer => ({
  id: 'c1',
  name: 'Ada’s laptop',
  platform: 'windows',
  isOnline: true,
  lastSeenAt: AT,
  ...values,
})

describe('my computers', () => {
  const view = (computers: MyComputers['computers']) =>
    html(createElement(ComputersPart, { projectKey: 'DEMO', computers }))

  it('says what is wrong and what to do, before what is only good to know', () => {
    const note = item({ name: 'DEBUG', status: 'note', fix: null, detail: 'Not set, and optional' })
    const shown = view([{ ...computer(), lastCheck: check([fine, note, item()]) }])
    for (const text of ['1 thing to fix', 'SHOP_KEY', 'Add it to .env.', 'DEBUG', '1 other thing in order', 'online']) {
      expect(shown).toContain(text)
    }
    expect(shown.indexOf('SHOP_KEY')).toBeLessThan(shown.indexOf('DEBUG'))
    expect(sortItems([fine, note, item()])).toEqual({ wrong: [item()], notes: [note], fine: 1 })
  })

  it('shows an offline computer with the time of its last check', () => {
    const shown = view([{ ...computer({ isOnline: false }), lastCheck: check([fine], true) }])
    for (const text of ['offline since 2026-12-22 09:00 UTC', 'Checked 2026-12-22 09:00 UTC', '>ready<']) {
      expect(shown).toContain(text)
    }
  })

  it('leads to the first check', () => {
    expect(view([])).toContain('href="vscode://adlc.adlc-extension/environment?project=DEMO"')
    expect(view([{ ...computer(), lastCheck: null }])).toContain('not checked for this project yet')
  })
})

describe('what runs', () => {
  const environment = (values: Partial<RunEnvironment> = {}): RunEnvironment => ({
    id: 'e1',
    computerId: 'c1',
    runId: RUN,
    folderName: 'shop',
    isOwn: false,
    status: 'running',
    services: [{ name: 'api', status: 'running', port: 4100 }],
    sharesDatabase: true,
    startedAt: AT,
    stoppedAt: null,
    ...values,
  })
  const view = (environments: RunEnvironment[]) =>
    html(
      createElement(RunningPart, {
        projectKey: 'DEMO',
        mine: { computers: [{ ...computer(), lastCheck: null }], environments },
      }),
    )

  it('has its ports, its run and a way to stop it', () => {
    const shown = view([environment()])
    for (const text of ['port 4100', `/runs/${RUN}"`, 'project=DEMO&amp;stop=e1', 'uses the same database']) {
      expect(shown).toContain(text)
    }
  })

  it('cannot be stopped twice', () => {
    const shown = view([environment({ status: 'stopped', stoppedAt: AT })])
    expect(shown).not.toContain('vscode://')
    expect(shown).not.toContain('uses the same database')
    expect(view([])).toContain('has started no services')
  })
})

describe('what the project needs', () => {
  const view = (values: Partial<ProjectEnvironment>) =>
    html(
      createElement(NeedsPart, {
        projectKey: 'DEMO',
        environment: {
          status: 'found',
          branch: 'main',
          url: null,
          description: null,
          problems: [],
          proposal: null,
          ...values,
        },
      }),
    )

  it('links to the file and names everything in it', () => {
    const shown = view({
      url: 'https://github.com/acme/shop/blob/main/.adlc/environment.yaml',
      description: {
        version: 1,
        tools: [{ name: 'node', version: '>=22' }],
        packages: [],
        envFiles: [],
        variables: [{ name: 'DEBUG', required: false, help: 'More log', database: false }],
        env: {},
        services: [
          {
            name: 'db',
            command: null,
            compose: { file: 'compose.yml', service: 'postgres' },
            folder: '',
            port: 5432,
            health: null,
            after: [],
            env: {},
          },
        ],
        commands: { setup: [{ command: 'npm ci', folder: '' }], seed: [], cleanup: [] },
      },
    })
    for (const text of [
      'href="https://github.com/acme',
      '&gt;=22',
      '>optional<',
      'More log',
      '>container<',
      'npm ci',
    ]) {
      expect(shown).toContain(text)
    }
    expect(shown).not.toContain('Packages')
  })

  it('has a way on in every other case', () => {
    expect(view({ status: 'no_repository' })).toContain('href="/projects/DEMO/code"')
    expect(view({ status: 'not_loaded' })).toContain('href="/projects/DEMO/code"')
    expect(view({ status: 'invalid', problems: [{ line: 3, message: 'Unknown field "tool".' }] })).toContain('Line 3:')
    const first = view({ status: 'missing', proposal: 'version: 1\n' })
    for (const text of ['ADLC: Propose Environment', 'version: 1', 'never their values']) expect(first).toContain(text)
    expect(view({ status: 'missing' })).not.toContain('A proposal')
  })
})

describe('CI and deployments', () => {
  const run = (values: Partial<CiRun> = {}): CiRun => ({
    id: 5,
    workflow: 'CI',
    title: 'Fix the login',
    branch: 'main',
    sha: SHA,
    state: 'failed',
    url: 'https://github.com/acme/shop/actions/runs/5',
    startedAt: AT,
    updatedAt: AT,
    by: 'ada',
    run: null,
    ...values,
  })
  const deployed = { state: 'active' as const, sha: SHA, ref: 'main', since: AT, by: 'grace', url: null }
  const production: DeployedEnvironment = {
    name: 'production',
    current: deployed,
    latest: { ...deployed, state: 'failed' },
    stories: [{ key: 'DEMO-4', number: 4, title: 'Fix the login' }],
  }
  const view = (values: Partial<Delivery> = {}) =>
    html(
      createElement(DeliveryParts, {
        projectKey: 'DEMO',
        delivery: {
          repository: { owner: 'acme', name: 'shop', defaultBranch: 'main', connection: 'pat' },
          checkedAt: AT,
          ci: { problem: null, state: null, runs: [], failures: [] },
          deployments: { problem: null, environments: [] },
          ...values,
        },
      }),
    )

  it('offers to debug only what came from a run and may be debugged', () => {
    const own = { id: RUN, workflowName: 'Delivery', canDebug: true }
    const ci = (one: CiRun) => view({ ci: { problem: null, state: 'failed', runs: [one], failures: [] } })
    expect(ci(run({ run: own }))).toContain('Debug this')
    expect(ci(run({ run: own }))).toContain('>failed<')
    expect(ci(run())).not.toContain('Debug this')
    expect(ci(run())).toContain('does not come from a run')
    expect(ci(run())).toContain(`href="https://github.com/acme/shop/commit/${SHA}"`)
    expect(whyNoDebug(run({ run: { ...own, canDebug: false } }))).toContain('a lead')
    expect(whyNoDebug(run({ state: 'passed' }))).toBeNull()
  })

  it('shows what is deployed, the attempt that failed, and the stories', () => {
    const shown = view({ deployments: { problem: null, environments: [production] } })
    for (const text of ['production', '>active<', '>failed<', 'ab12cd3<', '2026-12-22 09:00 UTC', '/stories/4"']) {
      expect(shown).toContain(text)
    }
    const nothing = view({ deployments: { problem: null, environments: [{ ...production, current: null }] } })
    expect(nothing).toContain('Nothing is deployed there now')
  })

  it('tells nothing there from may not see it', () => {
    expect(view()).toContain('Nothing ran on main yet')
    expect(view()).toContain('GitHub knows of no deployment')
    const refused = view({
      ci: { problem: 'missing_rights', state: null, runs: [], failures: [] },
      deployments: { problem: 'missing_rights', environments: [] },
    })
    expect(refused).toContain('Actions: read-only')
    expect(refused).toContain('Deployments: read-only')
    expect(refused).not.toContain('Nothing ran')
    expect(view({ repository: null })).toContain('Link a repository')
  })
})

describe('settings', () => {
  const view = (projectRole: 'lead' | 'developer') =>
    html(
      createElement(SettingsPart, {
        projectKey: 'DEMO',
        actor: { userId: 'u1', orgRole: 'member', projectRole },
        settings: { checkBeforeRun: true, drivers: ['process'] },
      }),
    )
  it('are changed by leads, and read by everybody', () => {
    expect(view('lead')).toContain('Save environment settings')
    expect(view('developer')).not.toContain('<form')
    expect(view('developer')).toContain('A run waits until its computer is ready.')
  })
})

describe('a run that waits', () => {
  const view = (userId: string, found: EnvironmentCheck | null) =>
    html(
      createElement(EnvironmentWait, {
        projectKey: 'DEMO',
        actor: { userId, orgRole: 'member', projectRole: 'developer' },
        run: { userId: 'u1' },
        check: found,
      }),
    )
  it('says what to do to the person who started it, and to others only that it waits', () => {
    expect(view('u1', check([item()]))).toContain('Add it to .env.')
    expect(view('u1', null)).toContain('VS Code checks')
    expect(view('u2', null)).toContain('Only they')
    expect(view('u2', null)).not.toContain('vscode://')
  })
})
