import { WorkflowNodeSchema, type WorkflowSpec } from '@adlc/contracts'
import { expect, it, vi } from 'vitest'
import { SPEC } from '../testing/runs.js'
import { missingModels, notFollowed } from './stepSettings.js'

const spec = (...steps: object[]): WorkflowSpec => ({
  ...SPEC,
  nodes: steps.map((data, at) =>
    WorkflowNodeSchema.parse({
      id: `s${at}`,
      kind: 'agent',
      label: at === 0 ? 'Build' : '',
      data: { agentSlug: 'a', ...data },
    }),
  ),
})

it('names what a coding agent does not follow', () => {
  const all = { model: 'm', maxTurns: 3, tools: ['read_files'], prompt: 'Do it' }
  expect(notFollowed(spec(all), 'claude-code')).toEqual([
    'Claude Code does not follow the model and the limit of requests of "Build".',
    'Claude Code is only asked to use fewer tools in "Build".',
  ])
  expect(notFollowed(spec(all), 'adlc')).toEqual([])
  expect(notFollowed(spec({ ...all, harness: 'adlc' }, { model: 'm', harness: 'copilot' }), 'adlc')).toEqual([
    'GitHub Copilot does not follow the model of "s1".',
  ])
  expect(notFollowed(spec({ prompt: 'Do it', onError: 'continue' }), 'copilot')).toEqual([])
})

it('names the models that the platform does not have, and asks only when a step wants one', async () => {
  const list = vi.fn(async () => ({ models: [{ id: 'x/good' }, { id: 'x/bad', problem: 'The key was refused.' }] }))
  expect(await missingModels(spec({}, { model: 'm', harness: 'copilot' }), 'adlc', list)).toEqual([])
  expect(list).not.toHaveBeenCalled()
  expect(await missingModels(spec({ model: 'bad' }, { model: 'good' }, { model: 'x/good' }), 'adlc', list)).toEqual([
    'ADLC does not have the model bad of "Build", so it will stop at that step.',
  ])
})
