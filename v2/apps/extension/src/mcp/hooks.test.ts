import { join } from 'node:path'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Seen } from '../runs/recorder.js'
import { HookActivity } from './hooks.js'

const FOLDER = join(process.cwd(), 'work')
const RUN = '.adlc/runs/3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f6f10'
const onStop = vi.fn()
let activity: HookActivity
let seen: Seen[] = []
beforeEach(() => {
  onStop.mockClear()
  seen = []
  activity = new HookActivity(FOLDER, onStop, (one) => void seen.push(one))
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
