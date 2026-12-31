import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import type { LayeredRule } from '@adlc/contracts'
import type { Seen } from '../runs/recorder.js'
import { Guard } from '../security/guard.js'
import { uuid } from '../testing/runs.js'
import { HookActivity } from './hooks.js'

const ROOT = process.cwd()
const FOLDER = join(ROOT, 'work')
const RUN = '.adlc/runs/3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f6f10'
const onStop = vi.fn()
let activity: HookActivity
let seen: Seen[] = []
let rules: LayeredRule[] = []
let place: { root: string; prefix: string } | null = null
beforeEach(() => {
  onStop.mockClear()
  seen = []
  rules = []
  place = { root: ROOT, prefix: 'work/' }
  activity = new HookActivity(
    FOLDER,
    onStop,
    (one) => void seen.push(one),
    new Guard(() => rules),
    () => place,
  )
})

const hook = (tool: string, input: Record<string, unknown> = {}, more: Record<string, unknown> = {}) =>
  activity.report({ session_id: 'one', hook_event_name: 'PostToolUse', tool_name: tool, tool_input: input, ...more })
/** The session shows that it works on the run by using its tools. */
const join1 = () => hook('mcp__adlc__adlc_next_step')

it('counts the tools of the session that works on the run, without the tools of the run', () => {
  hook('Bash')
  join1()
  hook('Bash')
  hook('Grep', {}, { hook_event_name: 'PostToolUseFailure' })
  hook('Bash', {}, { session_id: 'another' })
  hook('mcp__adlc__adlc_submit_plan')
  expect(activity.current).toEqual({ toolCalls: 2, changedFiles: [], skills: [] })
})

it('knows which files of the folder were changed', () => {
  join1()
  hook('Edit', { file_path: join(FOLDER, 'src', 'a.ts') })
  hook('Edit', { file_path: join(FOLDER, 'src', 'a.ts') })
  hook('Write', { file_path: 'b.ts' })
  hook('NotebookEdit', { notebook_path: join(FOLDER, 'c.ipynb') })
  hook('Write', { file_path: join(FOLDER, RUN, 'x', 'plan.md') })
  hook('Write', { file_path: join(FOLDER, '..', 'elsewhere.ts') })
  hook('Write', { file_path: join(FOLDER, 'failed.ts') }, { hook_event_name: 'PostToolUseFailure' })
  hook('Read', { file_path: join(FOLDER, 'read.ts') })
  expect(activity.current.changedFiles).toEqual(['src/a.ts', 'b.ts', 'c.ipynb'])
})

it('sees a skill that was used or read', () => {
  join1()
  hook('Skill', { skill: 'tdd' })
  hook('Read', { file_path: join(FOLDER, RUN, 'skills', 'review', 'SKILL.md') })
  hook('Read', { file_path: join(FOLDER, 'skills', 'other', 'SKILL.md') })
  hook('Skill', { skill: 'Not a slug!' })
  expect(activity.current.skills).toEqual(['tdd', 'review'])
})

it('tells when the harness ends its turn, and starts again after a step', () => {
  activity.report({ session_id: 'one', hook_event_name: 'Stop' })
  expect(onStop).not.toHaveBeenCalled()
  join1()
  hook('Bash')
  activity.report({ session_id: 'one', hook_event_name: 'Stop' })
  expect(onStop).toHaveBeenCalledOnce()
  activity.reset()
  expect(activity.current).toEqual({ toolCalls: 0, changedFiles: [], skills: [] })
})

it('ignores what it does not understand', () => {
  for (const input of [null, 'text', {}, { session_id: 'one', hook_event_name: 'New' }]) activity.report(input)
  join1()
  hook('Edit', { file_path: 7 })
  hook('Edit', 'text' as never)
  expect(activity.current).toEqual({ toolCalls: 2, changedFiles: [], skills: [] })
})

const FAILED = { hook_event_name: 'PostToolUseFailure' }

it('records each tool of that session with its result, and nothing else that it was given', () => {
  hook('Read', { file_path: join(FOLDER, 'early.ts') })
  join1()
  hook('Read', { file_path: join(FOLDER, 'src', 'a.ts') }, { duration_ms: 12.4, tool_response: { file: 'text' } })
  hook('Grep', { pattern: 'password', path: 'src' }, { ...FAILED, error: 'No such folder', agent_type: 'Explore' })
  hook('Read', { file_path: join(FOLDER, '..', 'elsewhere.ts') })
  hook('Bash', { command: 'ls' }, { session_id: 'another' })
  hook('mcp__adlc__adlc_submit_plan', { plan: 'x' })
  expect(seen).toEqual([
    { type: 'tool.called', tool: 'Read', path: 'src/a.ts', durationMs: 12 },
    { type: 'tool.failed', tool: 'Grep', path: 'src', agentName: 'Explore' },
    { type: 'tool.called', tool: 'Read' },
  ])
})

it('records how a command ended, as far as Claude Code says it', () => {
  join1()
  const bash = (more: Record<string, unknown>, input: Record<string, unknown> = {}) =>
    hook('Bash', { command: 'npm test', ...input }, more)
  bash({ tool_response: { stdout: 'fine', stderr: 'a warning', interrupted: false }, duration_ms: 5 })
  bash({ ...FAILED, error: 'Exit code 2\nnot fine' })
  bash({ ...FAILED, error: 'Stopped', is_interrupt: true })
  bash({ tool_response: { stdout: '', stderr: '', interrupted: true } })
  // These have no end that anyone knows.
  bash({ ...FAILED, error: 'You did not allow it.' })
  bash({ tool_response: { stdout: '' } }, { run_in_background: true })
  bash({ tool_response: 'something new' })
  const about = { type: 'command.finished', tool: 'Bash', command: 'npm test' }
  expect(seen).toEqual([
    { ...about, exitCode: 0, content: 'fine\na warning', durationMs: 5 },
    { ...about, exitCode: 2, content: 'Exit code 2\nnot fine' },
    { ...about, exitCode: null, content: 'Stopped' },
    { ...about, exitCode: null },
    { type: 'tool.failed', tool: 'Bash' },
    { type: 'tool.called', tool: 'Bash' },
    { ...about, exitCode: 0 },
  ])
})

// The rules of the project

const paths = (wanted: string[], values: Partial<LayeredRule> = {}, effect: 'block' | 'approval' = 'block') =>
  ({
    layer: 'project',
    rule: { id: uuid(1), kind: 'protected_paths', effect, paths: wanted },
    ...values,
  }) as LayeredRule
const commands = (...wanted: string[]): LayeredRule => ({
  layer: 'person',
  rule: { id: uuid(2), kind: 'commands', effect: 'block', commands: wanted },
})
const asks = (tool: string, input: Record<string, unknown>, more: Record<string, unknown> = {}) =>
  hook(tool, input, { hook_event_name: 'PreToolUse', ...more })?.hookSpecificOutput

it('refuses a change that a rule forbids, by the path from the root of the repository', () => {
  rules = [paths(['work/db/', 'other/'])]
  join1()
  const refused = asks('Edit', { file_path: join(FOLDER, 'db', '1.sql') })
  expect(refused).toMatchObject({ hookEventName: 'PreToolUse', permissionDecision: 'deny' })
  expect(refused!.permissionDecisionReason).toContain(
    'A rule of the project forbids this: Do not change work/db/ and other/.',
  )
  expect(asks('Write', { file_path: 'db/1.sql' })).toBeDefined()
  expect(asks('NotebookEdit', { notebook_path: join(ROOT, 'other', 'a.ipynb') })).toBeDefined()
  for (const file of [join(FOLDER, 'web', 'a.ts'), join(ROOT, 'db', '1.sql'), join(ROOT, '..', 'other', 'a.ts')]) {
    expect(asks('Edit', { file_path: file }), file).toBeUndefined()
  }
  expect(activity.seenActions).toEqual({
    actions: [
      { ruleId: uuid(1), how: 'prevented', path: 'work/db/1.sql', count: 2 },
      { ruleId: uuid(1), how: 'prevented', path: 'other/a.ipynb', count: 1 },
    ],
    commandsSeen: true,
  })
  // Asking is no use of a tool, and is not recorded.
  expect(activity.current.toolCalls).toBe(0)
  expect(seen).toEqual([])
})

it('refuses only what a rule blocks, for the session of the run, and not where there is an exception', () => {
  const file_path = join(FOLDER, 'db', '1.sql')
  rules = [paths(['db'])]
  expect(asks('Edit', { file_path })).toBeUndefined()
  join1()
  expect(asks('Edit', { file_path }, { session_id: 'another' })).toBeUndefined()
  expect(asks('Edit', { file_path })).toBeDefined()
  rules = [paths(['db'], {}, 'approval')]
  expect(asks('Edit', { file_path })).toBeUndefined()
  rules = [paths(['db'], { exceptions: ['work/db/1.sql'] })]
  expect(asks('Edit', { file_path })).toBeUndefined()
  rules = []
  expect(asks('Edit', { file_path })).toBeUndefined()
})

it('refuses a command, and tells when one ran all the same, never which', () => {
  rules = [commands('git push')]
  join1()
  const refused = asks('Bash', { command: 'cd web && git push origin main' })
  expect(refused!.permissionDecisionReason).toMatch(/^A rule of the person who started this run forbids this/)
  expect(asks('Bash', { command: 'git status' })).toBeUndefined()
  hook('Bash', { command: 'git push' })
  hook('Bash', { command: 'git push' }, { hook_event_name: 'PostToolUseFailure', error: 'Exit code 1' })
  expect(activity.seenActions.actions).toEqual([
    { ruleId: uuid(2), how: 'detected', path: null, count: 2 },
    { ruleId: uuid(2), how: 'prevented', path: null, count: 1 },
  ])
  activity.reset()
  expect(activity.seenActions).toEqual({ actions: [], commandsSeen: true })
})

it('does not say that it sees the commands before it knows the session', () => {
  hook('Bash', { command: 'ls' })
  expect(activity.seenActions.commandsSeen).toBe(false)
})
