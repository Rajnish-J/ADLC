// The environment as the person meets it: commands, questions, the view and the status bar.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { createServer, type AddressInfo } from 'node:net'
import { environmentLinkFor } from '@adlc/contracts'
import { ENVIRONMENT_FILE } from '@adlc/core/environment'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOOLS } from '../mcp/tools.js'
import { callTool } from '../testing/mcpClient.js'
import { FakeRun } from '../testing/runs.js'
import { openWindow } from '../testing/session.js'
import * as vscode from '../testing/vscode.js'
import { isAnswering } from './computer.js'
import type { EnvironmentRecord } from './register.js'
import type { EnvironmentNode, EnvironmentTree } from './view.js'

vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 })

const SECRET = 'blue-horse-battery'
let here: Awaited<ReturnType<typeof openWindow>>
let port: number
beforeEach(async () => {
  // A variable of the computer would win over the file.
  vi.stubEnv('DATABASE_URL', undefined)
  here = await openWindow()
  port = await freePort()
  await here.folder.write(
    'server.mjs',
    `import { createServer } from 'node:http'
     console.log('connected with ${SECRET}')
     createServer((_, response) => response.end('ok')).listen(Number(process.env.PORT), '127.0.0.1')`,
  )
  await here.folder.write('.env', `SHOP_KEY=${SECRET}\nDATABASE_URL=postgres://ada:${SECRET}@127.0.0.1:1/shop\n`)
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await here.close()
  await rm(`${here.folder.root}-adlc`, { recursive: true, force: true, maxRetries: 5 })
})

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  await new Promise((done) => server.close(done))
  return port
}
const describeProject = (more = '') =>
  here.folder.write(
    ENVIRONMENT_FILE,
    `version: 1
envFiles: [.env]
variables:
  SHOP_KEY: {}
  DATABASE_URL: { database: true }
services:
  api:
    command: node server.mjs
    port: ${port}
    health: /
    env: { PORT: '\${port.api}' }
${more}`,
  )
const run = (command: string, ...args: unknown[]) => vscode.commands.executeCommand(`adlc.${command}`, ...args)
const asked = (text: string) => here.shown.filter(([message]) => message.startsWith(text))
const tree = () => vscode.treeProviders.get('adlc.environment') as EnvironmentTree
const labels = (node?: EnvironmentNode): string[] =>
  tree()
    .getChildren(node)
    .flatMap((child) => {
      const { label, description } = tree().getTreeItem(child)
      return [`${String(label)}: ${String(description ?? '')}`, ...labels(child)]
    })

async function startRun(run = new FakeRun([{ harness: 'claude-code' }])) {
  here.platform.runs.unshift(run)
  here.reply('Start ', 'Start')
  here.start()
  await vi.waitFor(() => expect(here.opened).toHaveLength(1))
  return run
}

describe('the check', () => {
  it('says what is missing and what to do, in the view and the status bar', async () => {
    await describeProject()
    await here.folder.write('.env', 'DATABASE_URL=\n')
    here.start()
    expect(tree().getChildren()).toEqual([])
    await run('checkEnvironment')
    await here.says('Environment: 2 things to fix.')
    expect(labels()).toEqual([
      'Last check: 2 things to fix',
      'SHOP_KEY: Not set',
      'Add it to .env.: ',
      'DATABASE_URL: Not set',
      'Add it to .env.: ',
      `api: Not started. Port ${port} is free`,
    ])
    expect(vscode.environmentItem.text).toContain('2 things to fix')
  })

  it('names the line of a mistake', async () => {
    await here.folder.write(ENVIRONMENT_FILE, 'version: 1\nservice: {}\n')
    here.start()
    await run('checkEnvironment')
    expect(labels()).toEqual(expect.arrayContaining([expect.stringContaining('environment.yaml, line 2')]))
  })

  it('offers to describe a project that does not do it yet, and saves only after a yes', async () => {
    await here.folder.write('package.json', JSON.stringify({ engines: { node: '>=18' }, scripts: { dev: 'x' } }))
    // As a run leaves it, which would hide the description from git.
    await here.folder.write('.adlc/.gitignore', '*\n')
    here.start()
    await run('checkEnvironment')
    expect(labels().join('\n')).toContain('ADLC: Propose Environment')
    await run('proposeEnvironment')
    expect(here.folder.exists(ENVIRONMENT_FILE)).toBe(false)
    here.reply('Read the proposal', 'Save')
    await run('proposeEnvironment')
    expect(await here.folder.read(ENVIRONMENT_FILE)).toContain('version: 1')
    expect(await here.folder.read('.adlc/.gitignore')).toBe('*\n!environment.yaml\n')
  })
})

describe('stored values', () => {
  const gaps = async () => {
    await describeProject()
    await here.folder.write('.env', 'DATABASE_URL=\n')
    await here.folder.write('.gitignore', '.env\n')
    execFileSync('git', ['init', '--quiet'], { cwd: here.folder.root })
    here.platform.variables = { SHOP_KEY: SECRET, UNRELATED: 'other' }
    here.start()
  }

  it('are written after a yes that names the variables and the file', async () => {
    await gaps()
    here.reply('stored value for SHOP_KEY', 'Use the stored values')
    await run('checkEnvironment')
    expect(asked('Write this value to .env?')).toEqual([
      ['Write this value to .env?', { modal: true, detail: expect.stringContaining('SHOP_KEY') }, 'Write them'],
    ])
    // Nothing is fetched before the yes.
    expect([here.platform.askedValues, await here.folder.read('.env')]).toEqual([[], 'DATABASE_URL=\n'])

    here.reply('stored value for SHOP_KEY', 'Use the stored values')
    here.reply('Write this value', 'Write them')
    await run('checkEnvironment')
    expect(here.platform.askedValues).toEqual([['SHOP_KEY']])
    expect(await here.folder.read('.env')).toBe(`DATABASE_URL=\nSHOP_KEY=${SECRET}\n`)
    await here.says('Written to .env: SHOP_KEY.')
    expect(labels()).toContain('SHOP_KEY: Set')
    expect(JSON.stringify([here.shown, here.platform.checks, labels()])).not.toContain(SECRET)
  })

  it('are not fetched for a file that could be committed', async () => {
    await gaps()
    await here.folder.write('.gitignore', '')
    here.reply('stored value for SHOP_KEY', 'Use the stored values')
    await run('checkEnvironment')
    await here.says('Git does not ignore .env')
    expect(here.platform.askedValues).toEqual([])
  })

  it('are not offered to those who may not use them, and the check works without the platform', async () => {
    await gaps()
    const [details] = here.platform.projects
    here.platform.projects = [{ ...details!, role: 'viewer' }]
    await run('checkEnvironment')
    here.platform.isDown = true
    await run('checkEnvironment')
    expect(asked('Environment: 2 things to fix.')).toHaveLength(2)
    expect(JSON.stringify(here.shown)).not.toContain('stored value')
  })
})

describe('services', () => {
  it('start only after a yes to the exact commands, and again after a change', async () => {
    await describeProject()
    here.start()
    await run('startServices')
    expect(asked('Start the services')).toEqual([
      [
        'Start the services of this project?',
        { modal: true, detail: expect.stringContaining('node server.mjs') },
        'Run',
      ],
    ])
    await here.says('nothing ran')
    expect(await isAnswering(port)).toBe(false)

    here.reply('Start the services', 'Run')
    await run('startServices')
    await here.says(`Running: api at port ${port}.`)
    expect(await isAnswering(port)).toBe(true)
    expect(vscode.environmentItem.text).toContain('1 service')
    await run('stopServices')
    expect(await isAnswering(port)).toBe(false)

    await run('startServices')
    expect(asked('Start the services')).toHaveLength(2)
    await run('stopServices')
    await describeProject('env: { MORE: "1" }\n')
    await run('startServices')
    expect(asked('Start the services')).toHaveLength(3)
    expect(asked('Start the services')[2]![1]).toMatchObject({ detail: expect.stringContaining('MORE=1') })
  })

  it('never start in a folder that is not trusted', async () => {
    await describeProject()
    vscode.workspace.isTrusted = false
    here.reply('Start the services', 'Run')
    here.start()
    await run('startServices')
    await here.says('only in a folder that you trust')
    expect(asked('Start the services')).toEqual([])
  })

  it('show their log without secrets', async () => {
    await describeProject()
    here.reply('Start the services', 'Run')
    here.start()
    await run('startServices')
    await vi.waitFor(async () => {
      await run('showServiceLog')
      expect(vscode.outputChannel.text).toContain('connected with')
    })
    expect(vscode.outputChannel.text).not.toContain(SECRET)
  })

  it('end with the window, and with the run that they were started for', async () => {
    await describeProject()
    here.reply('Start the services', 'Run')
    const going = await startRun()
    await run('startServices')
    expect(await isAnswering(port)).toBe(true)
    going.end('cancelled')
    // The agent hears that the run is over, and then the window lets go of it.
    const settings = JSON.parse(await here.folder.read('.mcp.json')) as {
      mcpServers: { adlc: { url: string; headers: { Authorization: string } } }
    }
    const { url, headers } = settings.mcpServers.adlc
    const door = { mcpUrl: url, token: headers.Authorization.replace('Bearer ', '') }
    expect((await callTool(door, TOOLS.nextStep)).text).toContain('The run was cancelled')
    await vi.waitFor(async () => expect(await isAnswering(port)).toBe(false), 20_000)
    await run('startServices')
    expect(await isAnswering(port)).toBe(true)
    await here.restart()
    expect(await isAnswering(port)).toBe(false)
  })

  it('start again when they are still being stopped', async () => {
    await describeProject()
    here.reply('Start the services', 'Run')
    here.start()
    await run('startServices')
    const stopped = run('stopServices')
    await run('startServices')
    await stopped
    expect(await isAnswering(port)).toBe(true)
  })

  it('in containers need a yes of the project and of this computer', async () => {
    await here.folder.write(
      ENVIRONMENT_FILE,
      'version: 1\nservices:\n  db:\n    compose: { file: compose.yml, service: postgres }\n',
    )
    here.start()
    await run('startServices')
    await here.says('containers are switched off')
    vscode.configuration.set('adlc.allowContainers', true)
    here.shown.length = 0
    await run('startServices')
    await here.says('containers are switched off')
    here.platform.projects[0]!.project.settings = { environment: { drivers: ['process', 'container'] } }
    await vi.waitFor(() => expect(vscode.statusBarItem.text).toContain('Connected'))
    await run('startServices')
    // Without the yes nothing is started, so no program for containers is needed here.
    expect(asked('Start the services')[0]![1]).toMatchObject({
      detail: expect.stringContaining('docker compose -f compose.yml up --detach --wait postgres'),
    })
  })

  it('that a crashed window left are offered to be stopped', async () => {
    await describeProject()
    here.reply('Start the services', 'Run')
    here.start()
    await run('startServices')
    // The window is gone without a word: its record says another start than that of any window now.
    const [file] = await filesOf()
    const record = JSON.parse(await here.storage.read(file!)) as EnvironmentRecord
    await here.storage.write(file!, JSON.stringify({ ...record, window: { ...record.window, start: 'before' } }))
    here.reply('still run: api', 'Stop them')
    const shown = here.shown.length
    // A second window of the same computer finds it.
    here.start()
    // It asks the system about each process first. On Windows every question starts PowerShell.
    await vi.waitFor(() => expect(here.shown.slice(shown).join()).toContain('still run: api'), 20_000)
    await vi.waitFor(async () => expect(await isAnswering(port)).toBe(false), 20_000)
  })
})

describe('a link of the web app', () => {
  it('stops the services of this window after a yes', async () => {
    await describeProject()
    here.reply('Start the services', 'Run')
    here.start()
    await run('startServices')
    const [file] = await filesOf()
    const id = file!.replace('.json', '')
    await vscode.openLink(environmentLinkFor('DEMO', id))
    expect(asked('Stop the services of this window?')).toHaveLength(1)
    expect(await isAnswering(port)).toBe(true)
    here.reply('Stop the services', 'Stop them')
    await vscode.openLink(environmentLinkFor('DEMO', id))
    await vi.waitFor(async () => expect(await isAnswering(port)).toBe(false), 20_000)
  })

  it('says so when they are not on this computer', async () => {
    here.start()
    await vscode.openLink(environmentLinkFor('DEMO', crypto.randomUUID()))
    await here.says('do not run on this computer any more')
  })

  it('checks the folder, and asks when it does not know that the folder belongs to the project', async () => {
    await describeProject()
    here.start()
    await vscode.openLink(environmentLinkFor('OTHER'))
    expect(asked('Check the folder')).toHaveLength(1)
    expect(asked('Environment: ')).toEqual([])
    here.reply('Check the folder', 'Check')
    await vscode.openLink(environmentLinkFor('OTHER'))
    await here.says('Environment: ')
  })
})

/** The records of environments. The id of the computer lies there as well. */
const filesOf = async () =>
  (await (await import('node:fs/promises')).readdir(here.storage.root)).filter((name) => name.endsWith('.json'))

describe('an environment of its own', () => {
  const commit = () => {
    const git = (...args: string[]) =>
      here.folder.git('-c', 'user.name=Ada', '-c', 'user.email=ada@example.com', ...args)
    git('init', '--quiet', '-b', 'main')
    git('add', '--all')
    git('commit', '--quiet', '-m', 'First')
  }
  const made = async () => {
    const parent = `${here.folder.root}-adlc`
    const names = existsSync(parent) ? await (await import('node:fs/promises')).readdir(parent) : []
    return names.map((name) => join(parent, name))
  }
  const opened: string[] = []
  beforeEach(() => {
    opened.length = 0
    vscode.otherCommands.set('vscode.openFolder', ({ fsPath }: vscode.FakeUri) => void opened.push(fsPath))
  })

  it('copies the files with variables only after a yes, and deletes them with the folder', async () => {
    await describeProject("commands:\n  setup:\n    - command: node -e \"fs.writeFileSync('ready', '')\"\n")
    await here.folder.write('.gitignore', '.env\nready\n')
    commit()
    here.start()
    await run('makeEnvironment')
    expect(await made()).toEqual([])
    const [question] = asked('Make an environment')
    expect(question![1]).toMatchObject({ detail: expect.stringMatching(/\.env[^]*writeFileSync/) })

    here.reply('Make an environment', 'Make it without them')
    await run('makeEnvironment')
    const [first] = await made()
    expect(existsSync(join(first!, '.env'))).toBe(false)
    expect(existsSync(join(first!, 'ready'))).toBe(true)

    here.reply('Make an environment', 'Make it and copy the files')
    await run('makeEnvironment')
    const second = (await made()).find((path) => path !== first)!
    expect(await readFile(join(second, '.env'), 'utf8')).toContain(SECRET)
    expect(opened).toHaveLength(2)
    expect(here.folder.git('status', '--porcelain')).toBe('')

    const branch = `adlc/${second.slice(-12)}`
    vscode.window.showQuickPick.mockResolvedValue({ label: branch })
    await run('deleteEnvironment')
    expect(existsSync(second)).toBe(true)
    here.reply('Delete the environment', 'Delete')
    await run('deleteEnvironment')
    expect(existsSync(second)).toBe(false)
    expect(here.folder.git('branch', '--list', branch)).toBe('')
    expect(await made()).toEqual([first])
  })

  it('does not copy a file that git would offer for a commit', async () => {
    await here.folder.write('.gitignore', '')
    await describeProject()
    here.folder.git('init', '--quiet', '-b', 'main')
    here.folder.git('add', '.gitignore', 'server.mjs', ENVIRONMENT_FILE)
    here.folder.git('-c', 'user.name=A', '-c', 'user.email=a@example.com', 'commit', '--quiet', '-m', 'First')
    here.reply('Make an environment', 'Make the folder')
    here.start()
    await run('makeEnvironment')
    expect(asked('Make an environment')[0]![1]).toMatchObject({
      detail: expect.stringContaining('could be committed: .env'),
    })
    const [path] = await made()
    expect(existsSync(join(path!, '.env'))).toBe(false)
  })

  it('is offered when a run works with the repository already', async () => {
    await describeProject()
    await here.folder.write('.gitignore', '.env\n')
    commit()
    await startRun()
    here.reply('Another run works with this repository', 'Make a folder of its own')
    here.reply('Make an environment', 'Make it without them')
    vscode.window.showInputBox.mockResolvedValue('Fix the title')
    vscode.window.showQuickPick.mockImplementation(async (items) => items.at(-1))
    await run('startRun')
    expect(opened).toEqual(await made())
    await here.says('Start the run in the new window.')
  })
})

it('warns when another window works with the same database, and tells nobody the address', async () => {
  await describeProject()
  await startRun()
  await vi.waitFor(async () => expect(await filesOf()).toHaveLength(1), 20_000)
  const [file] = await filesOf()
  const text = await here.storage.read(file!)
  expect(text).not.toContain(SECRET)
  const record = JSON.parse(text) as EnvironmentRecord
  expect(record.databaseKeys).toHaveLength(1)
  const other = {
    ...record,
    id: '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f6f09',
    root: join(here.folder.root, '..', 'shop-two'),
  }
  await here.storage.write(`${other.id}.json`, JSON.stringify(other))
  await run('checkEnvironment')
  expect(labels().join('\n')).toContain('uses the same database (folder shop-two)')
  here.reply('Start the services', 'Run')
  await run('startServices')
  await here.says('uses the same database (folder shop-two)')
  const { requests } = here.platform
  expect(JSON.stringify(requests)).not.toMatch(/shop-two|databaseKeys/)
})

describe('what the platform and the agent hear', () => {
  /** The server of the run, after the agent took its first step. */
  const currentDoor = async () => {
    const { mcpServers } = JSON.parse(await here.folder.read('.mcp.json')) as {
      mcpServers: { adlc: { url: string; headers: { Authorization: string } } }
    }
    const { url, headers } = mcpServers.adlc
    const door = { mcpUrl: url, token: headers.Authorization.replace('Bearer ', '') }
    const step = await callTool(door, TOOLS.nextStep)
    return { ...door, step: step.text }
  }

  const waiting = () => {
    const run = new FakeRun([{ harness: 'claude-code' }])
    run.waitsForEnvironment = true
    return run
  }

  it('is what stops a run, and the same run goes on after the fix', async () => {
    await describeProject()
    await here.folder.write('.env', 'DATABASE_URL=\n')
    const { platform } = here
    const run = waiting()
    platform.runs.unshift(run)
    here.reply('Start ', 'Start')
    let fixed = false
    const show = vscode.window.showWarningMessage.getMockImplementation()!
    vscode.window.showWarningMessage.mockImplementation((async (message: string, ...rest: unknown[]) => {
      if (!message.includes('its environment is not ready')) return show(message as never, ...(rest as never[]))
      here.shown.push([message, ...rest])
      expect(here.opened).toEqual([])
      await here.folder.write('.env', `SHOP_KEY=${SECRET}\nDATABASE_URL=\n`)
      await describeProject('')
      await here.folder.write(ENVIRONMENT_FILE, 'version: 1\nenvFiles: [.env]\nvariables:\n  SHOP_KEY: {}\n')
      fixed = true
      return 'Check again'
    }) as never)
    here.start()
    await vi.waitFor(() => expect(here.opened).toHaveLength(1), 30_000)
    expect(fixed).toBe(true)
    await here.says('SHOP_KEY: Not set. Add it to .env.')
    const ofRun = platform.checks.filter((check) => check.run?.id === run.run.id)
    expect(ofRun[0]!.items).toContainEqual(expect.objectContaining({ name: 'SHOP_KEY', status: 'missing' }))
    expect(ofRun.at(-1)!.items).toEqual([expect.objectContaining({ name: 'SHOP_KEY', status: 'ok' })])
    // The same run, the same computer, and no value and no folder of this computer.
    expect(new Set(platform.checks.map(({ computer }) => computer.key)).size).toBe(1)
    expect([...platform.computers.keys()]).toEqual([platform.checks[0]!.computer.key])
    expect(JSON.stringify(platform.checks)).not.toContain(SECRET)
    expect(JSON.stringify(platform.checks)).not.toContain(here.folder.root)
  })

  it('is what the tools say, without a value, and what runs is told as well', async () => {
    await describeProject()
    await startRun()
    const door = await currentDoor()
    expect(door.step).toContain(TOOLS.startServices)
    const check = await callTool(door, TOOLS.checkEnvironment, {})
    expect(check.text).toMatch(/not ready[^]*api: Not started|ready[^]*SHOP_KEY/)
    here.reply('Start the services', 'Run')
    const started = await callTool(door, TOOLS.startServices, {})
    expect(started.text).toContain(`api: running at port ${port}`)
    const log = await vi.waitFor(async () => {
      const { text } = await callTool(door, TOOLS.serviceLogs, {})
      expect(text).toContain('connected with')
      return text
    })
    expect([check.text, started.text, log].join()).not.toContain(SECRET)
    const { environments } = here.platform
    await vi.waitFor(() => expect([...environments.values()]).toMatchObject([{ status: 'running' }]))
    const [id] = environments.keys()
    await run('stopServices')
    await vi.waitFor(() => expect(environments.get(id!)).toMatchObject({ status: 'stopped' }))
    expect(JSON.stringify([...environments.values()])).not.toContain(SECRET)
  })

  it('has no tools for a project that describes nothing', async () => {
    await startRun()
    const door = await currentDoor()
    expect(door.step).not.toContain(TOOLS.checkEnvironment)
    await expect(callTool(door, TOOLS.checkEnvironment)).rejects.toThrow('not found')
  })
})
