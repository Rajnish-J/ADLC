import { existsSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import {
  QUALITY_MEASURES,
  restoreLinkFor,
  runLinkFor,
  testsLinkFor,
  WorkflowNodeSchema,
  type Score,
} from '@adlc/contracts'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TOOLS } from '../mcp/tools.js'
import { callTool, NEW_PROTOCOL, OLD_PROTOCOL, rpc } from '../testing/mcpClient.js'
import { ME, storyWith, workflowWith } from '../testing/platform.js'
import { FakeRun, SPEC, startedRun, uuid, type FakeStep } from '../testing/runs.js'
import { openWindow } from '../testing/session.js'
import * as vscode from '../testing/vscode.js'

let here: Awaited<ReturnType<typeof openWindow>>
beforeEach(async () => {
  here = await openWindow()
})
afterEach(() => here.close())

const STORY = storyWith(12, '').id
/** A run somebody asked for on the web. */
const requested = (
  steps: FakeStep[] = [{ harness: 'claude-code' }],
  more: ConstructorParameters<typeof FakeRun>[1] = {},
) => {
  const run = new FakeRun(steps, { storyId: STORY, ...more })
  here.platform.runs.unshift(run)
  return run
}
const tellChanged = (run: FakeRun) =>
  here.platform.tell({ type: 'run.changed', projectKey: 'DEMO', runId: run.run.id, action: 'changed', actorId: null })
const online = () => vi.waitFor(() => expect(here.platform.windows.size).toBe(1))
const windowId = () => [...here.platform.windows.keys()][0]!
const quiet = () => new Promise((resolve) => setTimeout(resolve, 60))
const asks = () => here.shown.filter(([message]) => message.startsWith('Start '))
const openPages = () => (vscode.env.openExternal.mock.calls as unknown[][]).map(([uri]) => String(uri))

/** The address and the secret Claude Code reads in the folder. */
async function claudeDoor() {
  // A run asks git a few things before it starts, which can take seconds on Windows.
  await vi.waitFor(() => expect(here.opened.some(({ harness }) => harness === 'claude-code')).toBe(true), 10_000)
  const { adlc } = (JSON.parse(await here.folder.read('.mcp.json')) as Settings).mcpServers
  return { mcpUrl: adlc.url, token: adlc.headers.Authorization.replace('Bearer ', '') }
}
interface Settings {
  mcpServers: { adlc: { url: string; headers: { Authorization: string } } }
}
const idIn = (text: string) => /Assignment id: (\S+)/.exec(text)![1]!

describe('this window', () => {
  it('says which harnesses it has, and signs off', async () => {
    here.start()
    await online()
    const id = windowId()
    expect(here.platform.windows.get(id)).toEqual(['claude-code', 'copilot'])
    vscode.installExtension('saoudrizwan.claude-dev')
    await vi.waitFor(() => expect(here.platform.windows.get(id)).toContain('cline'))
    await here.restart()
    await vi.waitFor(() => expect(here.platform.windows.has(id)).toBe(false))
  })

  it('is no place for runs without a trusted folder', async () => {
    vscode.workspace.isTrusted = false
    requested()
    here.start()
    await vi.waitFor(() =>
      expect(here.platform.requests.some(({ path }) => path.endsWith('/me/stories') || path.endsWith('/events'))).toBe(
        true,
      ),
    )
    await quiet()
    expect(here.platform.windows.size).toBe(0)
    expect(asks()).toEqual([])
    vscode.trustWorkspace()
    await online()
    await here.says('Start DEMO-12')
  })
})

describe('a run from the web', () => {
  it('starts after a yes, runs through both harnesses and leaves the folder as it was', async () => {
    await here.folder.write('.mcp.json', '{ "mcpServers": {} }')
    const run = requested([{ harness: 'claude-code', needsApproval: true }, { harness: 'copilot' }])
    here.reply('Start DEMO-12 in Claude Code', 'Start')
    here.start()
    const claude = await claudeDoor()
    expect(asks()[0]![0]).toContain('in the folder shop')
    expect(run.run.clientId).toBe(windowId())
    expect(here.opened[0]!.prompt).toContain('DEMO-12')
    // The secret goes to the harness in its settings, and never through the chat.
    expect(JSON.stringify([here.opened, here.shown, [...here.context.savedState]])).not.toContain(claude.token)

    const plan = await callTool(claude, TOOLS.nextStep)
    await callTool(claude, TOOLS.submitPlan, { assignmentId: idIn(plan.text), plan: 'My plan' })
    here.reply('waits for approval', 'Review in browser')
    tellChanged(run)
    await vi.waitFor(() =>
      expect(openPages()).toEqual([`https://adlc.example.com/projects/DEMO/workflow/runs/${uuid(1)}`]),
    )

    const waiting = callTool(claude, TOOLS.nextStep)
    run.approve()
    tellChanged(run)
    const work = await waiting
    expect(work.text).toContain('My plan')
    await callTool(claude, TOOLS.completeStep, { assignmentId: idIn(work.text), summary: 'Fixed' })
    expect((await callTool(claude, TOOLS.nextStep)).text).toContain('GitHub Copilot, which takes over')

    expect(here.opened.map(({ harness }) => harness)).toEqual(['claude-code', 'copilot'])
    const [server] = vscode.mcpProviders.get('adlc.run')!.provideMcpServerDefinitions()
    const copilot = { mcpUrl: String(server!.uri), token: server!.headers.Authorization!.replace('Bearer ', '') }
    expect(copilot.token).not.toBe(claude.token)
    const second = await callTool(copilot, TOOLS.nextStep)
    expect(second.text).toContain('Fixed')
    await callTool(copilot, TOOLS.submitPlan, { assignmentId: idIn(second.text), plan: 'Plan 2' })
    const last = await callTool(copilot, TOOLS.nextStep)
    await callTool(copilot, TOOLS.completeStep, { assignmentId: idIn(last.text), summary: 'Reviewed' })
    expect((await callTool(copilot, TOOLS.nextStep)).text).toContain('The run is complete')

    await here.says('DEMO-12 is complete')
    // Its harness can still hear the end for a moment. Then everything is taken back.
    await vi.waitFor(() => expect(here.context.savedState.has('adlc.activeRun')).toBe(false), 5_000)
    expect(await here.folder.read('.mcp.json')).toBe('{ "mcpServers": {} }')
    expect(here.folder.exists('.claude')).toBe(false)
    expect(vscode.mcpProviders.get('adlc.run')!.provideMcpServerDefinitions()).toEqual([])
    await expect(callTool(copilot, TOOLS.nextStep)).rejects.toThrow()
  }, 30_000)

  it('shows Claude Code the tools of its step, and all of them to who would not see a change', async () => {
    requested([
      { harness: 'claude-code', toolGroups: ['run'] },
      { harness: 'copilot', toolGroups: ['run'] },
    ])
    here.reply('Start DEMO-12 in Claude Code', 'Start')
    here.start()
    const claude = await claudeDoor()
    const sees = async (door: typeof claude, protocol = NEW_PROTOCOL) =>
      (await rpc(door, 'tools/list', {}, { protocol })).result!.tools!.map(({ name }) => name)
    expect(await sees(claude)).toContain(TOOLS.searchMemory)
    const plan = await callTool(claude, TOOLS.nextStep)
    expect(await sees(claude)).toEqual([TOOLS.nextStep, TOOLS.submitPlan, TOOLS.completeStep])
    expect(await sees(claude, OLD_PROTOCOL)).toContain(TOOLS.searchMemory)

    await callTool(claude, TOOLS.submitPlan, { assignmentId: idIn(plan.text), plan: 'Plan' })
    const work = await callTool(claude, TOOLS.nextStep)
    await callTool(claude, TOOLS.completeStep, { assignmentId: idIn(work.text), summary: 'Done' })
    await callTool(claude, TOOLS.nextStep)
    const [server] = vscode.mcpProviders.get('adlc.run')!.provideMcpServerDefinitions()
    const copilot = { mcpUrl: String(server!.uri), token: server!.headers.Authorization!.replace('Bearer ', '') }
    await callTool(copilot, TOOLS.nextStep)
    expect(await sees(copilot)).toContain(TOOLS.searchMemory)
  })

  it('is left alone after a no, and not asked about again', async () => {
    const run = requested()
    here.start()
    await here.says('Start DEMO-12')
    tellChanged(run)
    await quiet()
    expect(asks()).toHaveLength(1)
    expect(run.run.status).toBe('requested')
    expect(here.opened).toEqual([])
  })

  it.each<[string, ConstructorParameters<typeof FakeRun>[1]]>([
    ['of someone else', { userId: uuid(77) }],
    ['for another window', { clientId: 'another-window' }],
    ['that is over', { status: 'expired' }],
    ['that somebody has', { status: 'running' }],
    ['that the extension of old drives', { driver: 'extension' }],
  ])('%s is none of its business', async (_name, more) => {
    requested(undefined, more)
    here.start()
    await online()
    await quiet()
    expect(asks()).toEqual([])
  })

  it('for no window in particular is asked about where the person is', async () => {
    vscode.setFocused(false)
    requested()
    here.start()
    await online()
    await quiet()
    expect(asks()).toEqual([])
    vscode.setFocused(true)
    await here.says('Start DEMO-12')
  })

  it('without a story is named after its workflow, which cannot put a link in the question', async () => {
    requested(undefined, { storyId: null, workflowName: '[Click](command:adlc.signOut)' })
    here.start()
    await here.says('Start Click(command:adlc.signOut) in Claude Code?')
  })

  it('that expired while the question was open says so', async () => {
    const run = requested()
    here.reply('Start DEMO-12', 'Start')
    const { claim } = FakeRun.prototype
    run.claim = (clientId) => {
      run.run.status = 'expired'
      return claim.call(run, clientId)
    }
    here.start()
    await here.says('Nobody picked this run up in time.')
    expect(here.opened).toEqual([])
  })
})

describe('a link', () => {
  const link = (run: FakeRun) => runLinkFor('DEMO', run.run.id)

  it('starts the run after a yes in a dialog, also when a question about it is still open', async () => {
    const run = requested()
    here.start()
    await here.says('Start DEMO-12')
    here.reply('Start DEMO-12 in Claude Code?', 'Start')
    await vscode.openLink(link(run))
    expect(asks()[1]![1]).toMatchObject({ modal: true, detail: expect.stringContaining('Fix the *login*') as string })
    expect(run.run.status).toBe('running')
    expect(here.opened).toHaveLength(1)
    await vscode.openLink(link(run))
    await here.says('DEMO-12 runs here already.')
  })

  it.each([
    ['someone else started', { userId: uuid(77) }, 'started by someone else'],
    ['is over', { status: 'completed' as const }, 'does not wait for VS Code any more'],
  ])('to a run that %s does nothing', async (_name, more, message) => {
    const run = requested(undefined, { clientId: 'another-window', ...more })
    here.start()
    await online()
    await vscode.openLink(link(run))
    await here.says(message)
    expect(asks()).toEqual([])
  })

  it.each([
    `vscode://adlc.adlc-extension/run?project=DEMO&run=../../me`,
    `vscode://adlc.adlc-extension/run?project=demo/..&run=${uuid(1)}`,
    'vscode://adlc.adlc-extension/run',
  ])('that makes no sense is refused: %s', async (bad) => {
    here.start()
    await online()
    const before = here.platform.requests.length
    await vscode.openLink(bad)
    await here.says('does not lead to a run')
    expect(here.platform.requests.slice(before).filter(({ path }) => path.includes('/runs/'))).toEqual([])
  })

  it('that makes no sense restores nothing', async () => {
    here.start()
    await online()
    await vscode.openLink('vscode://adlc.adlc-extension/restore?project=DEMO&run=1')
    await here.says('does not lead to a step')
  })

  it('runs the tests again, but only for the run of this window and after a yes', async () => {
    const run = requested()
    const tests = testsLinkFor('DEMO', run.run.id, 'Unit tests')
    here.start()
    await here.says('Start DEMO-12')
    await vscode.openLink(tests)
    await here.says('not going on in this window')

    here.reply('Start DEMO-12 in Claude Code?', 'Start')
    await vscode.openLink(link(run))
    const again = 'Run the tests of DEMO-12'
    here.reply(again, undefined)
    await vscode.openLink(tests)
    expect(here.shown.join('\n')).not.toContain('does not say how it is tested')
    here.reply(again, 'Run')
    await vscode.openLink(tests)
    await here.says('does not say how it is tested')
    await vscode.openLink(testsLinkFor('DEMO', uuid(99)))
    expect(here.shown.at(-1)![0]).toContain('not going on in this window')
  })

  it('is not followed for anything else', async () => {
    here.start()
    await vscode.openLink('vscode://adlc.adlc-extension/other?run=1')
    expect(here.shown).toEqual([])
  })
})

describe('Start Run', () => {
  beforeEach(() => {
    here.platform.onStart = (input) => startedRun(input, input.storyNumber ? STORY : null)
  })
  const choose = (...labels: string[]) => {
    for (const label of labels) {
      vscode.window.showQuickPick.mockImplementationOnce(async (items) => items.find((item) => item.label === label))
    }
  }

  it('starts a story in this window, without asking whether to', async () => {
    here.start()
    await online()
    choose('Claude Code')
    await vscode.commands.executeCommand('adlc.startRun', { story: storyWith(12, 'Fix') })
    const [run] = here.platform.runs
    expect(run!.run).toMatchObject({ status: 'running', clientId: windowId(), storyId: STORY })
    expect(asks()).toEqual([])
    expect(here.opened).toHaveLength(1)
    // One at a time.
    choose('Claude Code')
    await vscode.commands.executeCommand('adlc.startRun', { story: storyWith(12, 'Fix') })
    await here.says('One run at a time')
    expect(here.platform.runs).toHaveLength(1)
  })

  it('starts a quick fix, with the workflow and the harness the person picks', async () => {
    here.platform.workflows.push(workflowWith(2, 'Quick'))
    here.start()
    await online()
    choose('Quick fix', 'Quick', 'GitHub Copilot')
    vscode.window.showInputBox.mockResolvedValueOnce(' Rename it ')
    await vscode.commands.executeCommand('adlc.startRun')
    expect(here.platform.runs[0]!.run).toMatchObject({ prompt: 'Rename it', harness: 'copilot', storyId: null })
    expect(here.opened[0]!.harness).toBe('copilot')
  })

  describe('a workflow that wants a model', () => {
    const spec: typeof SPEC = {
      ...SPEC,
      nodes: [
        WorkflowNodeSchema.parse({
          id: 'a',
          kind: 'agent',
          label: 'Build',
          data: { agentSlug: 'builder', model: 'm' },
        }),
      ],
    }
    const WARNING = 'This workflow has settings that will not be followed'

    it.each([
      ['starts all the same after a yes', 'Start', 1],
      ['does not start without one', undefined, 0],
    ])('%s', async (_name, answer, runs) => {
      here.platform.workflowSpec = spec
      here.start()
      await online()
      choose('Claude Code')
      here.reply(WARNING, answer)
      await vscode.commands.executeCommand('adlc.startRun', { story: storyWith(12, 'Fix') })
      await here.says(WARNING)
      const [, options] = here.shown.find(([message]) => message.startsWith(WARNING))!
      expect(options).toMatchObject({ detail: 'Claude Code does not follow the model of "Build".' })
      expect(here.platform.runs).toHaveLength(runs)
    })

    it('says so too when the run was started on the web', async () => {
      requested([{ harness: 'claude-code' }], { specSnapshot: spec })
      here.start()
      await here.says('Claude Code does not follow the model of "Build".')
      expect(asks()[0]![0]).toMatch(/^Start DEMO-12/)
    })
  })

  it('says how good each coding agent was here, to those who may see it', async () => {
    const finished = { kind: 'value' as const, value: 0.824, runs: 40 }
    const nothing = { kind: 'too_few' as const, runs: 2 }
    const score = (value: typeof finished | typeof nothing) => ({
      ended: { completed: 0, failed: 0, cancelled: 0, expired: 0 },
      measures: Object.fromEntries(QUALITY_MEASURES.map((name) => [name, value])) as Score['measures'],
      runsWithLostTests: 0,
      problems: { note: 0, approval: 0, block: 0 },
    })
    const rows = [
      { name: 'claude-code', ...score(finished) },
      { name: 'copilot', ...score(nothing) },
    ]
    here.platform.scorecard = { days: 90, by: 'harness', all: score(finished), rows }
    const details = async (role: 'lead' | 'developer') => {
      here.platform.projects[0]!.role = role
      vscode.window.showQuickPick.mockClear()
      vscode.window.showQuickPick.mockResolvedValueOnce(undefined)
      await vscode.commands.executeCommand('adlc.startRun', { story: storyWith(12, 'Fix') })
      const items = vscode.window.showQuickPick.mock.lastCall![0] as { label: string; detail: string }[]
      return Object.fromEntries(items.map(({ label, detail }) => [label, detail]))
    }
    here.start()
    await online()
    expect(await details('lead')).toMatchObject({
      'Claude Code': 'Finished 82% of 40 runs in 90 days.',
      'GitHub Copilot': 'Too few runs here to say how good it is.',
    })
    expect(new Set(Object.values(await details('developer')))).toEqual(new Set(['']))
    // Nobody has to wait for a hint that does not come.
    here.platform.scorecard = undefined
    expect(new Set(Object.values(await details('lead')))).toEqual(new Set(['']))
  })

  it('offers only the harnesses the project allows', async () => {
    here.platform.projects[0]!.project.settings = { allowedHarnesses: ['codex'] }
    here.start()
    await online()
    await vscode.commands.executeCommand('adlc.startRun', { story: storyWith(12, 'Fix') })
    await here.says('no coding agent that the project may use')
    expect(here.platform.runs).toEqual([])
  })

  it('offers to sign in when nobody is', async () => {
    here.platform.tokens.clear()
    here.start()
    await vi.waitFor(() => expect(vscode.statusBarItem.text).toContain('Sign in'))
    await vscode.commands.executeCommand('adlc.startRun')
    await here.says('Sign in to ADLC to start a run')
  })
})

describe('when something is in the way', () => {
  it('a harness works with step files when its settings are in the repository', async () => {
    here.folder.git('init', '--quiet')
    await here.folder.write('.mcp.json', '{}')
    here.folder.git('add', '.mcp.json')
    requested()
    here.reply('Start DEMO-12', 'Start')
    here.start()
    await here.says('.mcp.json is in the repository')
    await vi.waitFor(() => expect(here.opened[0]?.prompt).toContain(`.adlc/runs/${uuid(1)}/next-claude-code.md`))
    expect(await here.folder.read('.mcp.json')).toBe('{}')
    // Before the step, git looks at the folder. That takes a while on Windows.
    await vi.waitFor(
      async () =>
        expect(await here.folder.read(`.adlc/runs/${uuid(1)}/next-claude-code.md`)).toContain('Plan this step'),
      { timeout: 4_000 },
    )
  })

  it('the run goes on after a restart, and asks before it opens a harness', async () => {
    const run = requested()
    here.reply('Start DEMO-12', 'Start')
    here.start()
    const before = await claudeDoor()
    await here.restart()
    // Closing the window put the settings back.
    await here.says('The next step of DEMO-12 is ready for Claude Code')
    expect(here.folder.exists('.mcp.json')).toBe(false)
    expect(here.opened).toHaveLength(1)
    here.reply('The next step of DEMO-12', 'Continue')
    await here.restart()
    await vi.waitFor(() => expect(here.opened).toHaveLength(2))
    const after = await claudeDoor()
    expect(after.token).not.toBe(before.token)
    expect((await callTool(after, TOOLS.nextStep)).text).toContain('Plan this step')
    expect(run.run.clientId).toBe(windowId())
  })

  it('signing out takes everything back, and signing in goes on', async () => {
    requested()
    here.reply('Start DEMO-12', 'Start')
    here.start()
    const door = await claudeDoor()
    await vscode.commands.executeCommand('adlc.signOut')
    await vi.waitFor(() => expect(here.folder.exists('.mcp.json')).toBe(false))
    await expect(callTool(door, TOOLS.nextStep)).rejects.toThrow()
  })

  it('a run that was cancelled on the web ends here', async () => {
    const run = requested()
    here.reply('Start DEMO-12', 'Start')
    here.start()
    const door = await claudeDoor()
    const waiting = callTool(door, TOOLS.nextStep)
    await waiting
    run.end('cancelled')
    tellChanged(run)
    await here.says('DEMO-12 was cancelled')
    expect((await callTool(door, TOOLS.nextStep)).text).toContain('The run was cancelled')
  })

  it('opens the run in the browser, or says that there is none', async () => {
    here.start()
    await online()
    await vscode.commands.executeCommand('adlc.openRun')
    await here.says('No run is going on')
    const run = requested()
    here.reply('Start DEMO-12', 'Start')
    tellChanged(run)
    await claudeDoor()
    await vscode.commands.executeCommand('adlc.openRun')
    expect(openPages()).toEqual([`https://adlc.example.com/projects/DEMO/workflow/runs/${uuid(1)}`])
    expect(ME.user.id).toBe(run.run.userId)
  })
})

describe('going back to a step', () => {
  const [FIRST, RETRY] = [uuid(1), uuid(2)]
  /** The folders that were opened in new windows. */
  let opened: string[]
  beforeEach(async () => {
    opened = []
    vscode.otherCommands.set('vscode.openFolder', ({ fsPath }: { fsPath: string }, options: unknown) => {
      expect(options).toEqual({ forceNewWindow: true })
      opened.push(fsPath)
    })
    here.folder.git('init', '--quiet')
    here.folder.git('config', 'core.autocrlf', 'false')
    await here.folder.write('a.ts', 'first\n')
    here.folder.git('add', '--all')
    here.folder.git('-c', 'user.name=Ada', '-c', 'user.email=a@example.com', 'commit', '--quiet', '-m', 'First')
  })
  afterEach(() => rm(`${here.folder.root}-adlc`, { recursive: true, force: true, maxRetries: 5 }))

  /** A run whose agent broke the file after its step began. */
  async function firstRun() {
    const run = requested()
    await here.folder.write('a.ts', 'good\n')
    here.reply('Start DEMO-12', 'Start')
    here.start()
    const claude = await claudeDoor()
    const plan = await callTool(claude, TOOLS.nextStep)
    await here.folder.write('a.ts', 'broken\n')
    await callTool(claude, TOOLS.submitPlan, { assignmentId: idIn(plan.text), plan: 'Plan' })
    const work = await callTool(claude, TOOLS.nextStep)
    await callTool(claude, TOOLS.completeStep, { assignmentId: idIn(work.text), error: 'It broke' })
    await callTool(claude, TOOLS.nextStep)
    await here.says('DEMO-12 failed')
    await vi.waitFor(() => expect(here.context.savedState.has('adlc.activeRun')).toBe(false), 5_000)
    return run
  }
  const retryOf = (stepId = 'step-1') =>
    requested([{ harness: 'claude-code', toolGroups: ['run', 'recordings'] }], {
      id: RETRY,
      parentRunId: FIRST,
      fromStepId: stepId,
    })

  it('saves the files, restores them after a yes, and starts the new run only there', async () => {
    await firstRun()
    const saved = here.platform.evidence.flatMap(({ items }) => items).filter(({ type }) => type === 'files.saved')
    expect(saved).toMatchObject([{ stepId: 'step-1' }])

    const link = restoreLinkFor('DEMO', FIRST, 'step-1')
    await vscode.openLink(link)
    expect(here.shown.at(-1)).toMatchObject([
      'Restore "step-1" of DEMO-12?',
      { modal: true, detail: expect.stringContaining('Your open folder stays as it is.') as string },
      'Restore into a new folder',
    ])
    expect(opened).toEqual([])

    const retry = retryOf()
    here.opened.length = 0
    const before = asks().length
    here.reply('Restore "step-1"', 'Restore into a new folder')
    await vscode.openLink(runLinkFor('DEMO', RETRY))
    expect(opened).toHaveLength(1)
    // This window has other files, so it does not take the run.
    tellChanged(retry)
    await quiet()
    expect(asks()).toHaveLength(before)
    expect(retry.run.status).toBe('requested')
    expect(await here.folder.read('a.ts')).toBe('broken\n')

    vscode.openRealFolder('restored', opened[0]!)
    here.reply('Start DEMO-12', 'Start')
    await here.restart()
    await vi.waitFor(() => expect(here.opened).toHaveLength(1), 5_000)
    expect(retry.run.status).toBe('running')
    expect(await readFile(`${opened[0]!}/a.ts`, 'utf8')).toBe('good\n')
    const { adlc } = (JSON.parse(await readFile(`${opened[0]!}/.mcp.json`, 'utf8')) as Settings).mcpServers
    const door = { mcpUrl: adlc.url, token: adlc.headers.Authorization.replace('Bearer ', '') }
    expect((await callTool(door, TOOLS.nextStep)).text).toContain(TOOLS.runHistory)
    expect((await callTool(door, TOOLS.runHistory)).text).toBe('The payment test failed twice.')
  }, 30_000)

  it('says why when the files are not here', async () => {
    await firstRun()
    retryOf('step-9')
    await vscode.openLink(runLinkFor('DEMO', RETRY))
    await here.says('The files of this step are not here.')
    expect(opened).toEqual([])
  }, 20_000)

  it('asks before it deletes an old folder, and only once', async () => {
    await firstRun()
    here.reply('Restore "step-1"', 'Restore into a new folder')
    await vscode.openLink(restoreLinkFor('DEMO', FIRST, 'step-1'))
    const [made] = here.context.savedState.get('adlc.restoredFolders') as { madeAt: string }[]
    here.context.savedState.set('adlc.restoredFolders', [{ ...made, madeAt: '2026-01-01T00:00:00.000Z' }])
    const asked = () => here.shown.filter(([message]) => message.includes('Delete it?'))

    await here.restart()
    await vi.waitFor(() => expect(asked()).toHaveLength(1), 5_000)
    expect(existsSync(opened[0]!)).toBe(true)
    here.reply('Delete it?', 'Delete')
    await here.restart()
    await vi.waitFor(() => expect(existsSync(opened[0]!)).toBe(false), 5_000)
    await vi.waitFor(() => expect(here.context.savedState.get('adlc.restoredFolders')).toEqual([]))
  }, 30_000)
})
